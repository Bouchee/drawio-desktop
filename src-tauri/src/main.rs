mod draft;
mod export;
mod menu;
use base64::{engine::general_purpose::STANDARD, Engine};
use draft::{Draft, Snapshot};
use serde::Serialize;
use std::collections::HashMap;
use std::{
    fs,
    io::{self, Write},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State, WebviewWindow};

#[derive(Serialize)]
struct Entry {
    id: usize,
    name: String,
}
struct Document {
    path: PathBuf,
    stamp: Option<Version>,
}
#[derive(Default)]
struct Files {
    docs: Vec<Document>,
    pending: Option<Entry>,
    draft: Option<Draft>,
    ready: bool,
}
type Store = Mutex<HashMap<String, Files>>;
fn editor<'a>(
    map: &'a mut HashMap<String, Files>,
    window: &WebviewWindow,
) -> Result<&'a mut Files, String> {
    map.get_mut(window.label())
        .ok_or_else(|| "Unknown editor".into())
}
fn drafts(app: &tauri::AppHandle) -> PathBuf {
    if cfg!(debug_assertions) {
        if let Some(dir) = std::env::var_os("DRAWIO_TEST_DIR") {
            return PathBuf::from(dir).join("drafts");
        }
    }
    app.path().app_data_dir().expect("app data").join("drafts")
}

#[derive(PartialEq)]
struct Version {
    modified: SystemTime,
    inode: u64,
    length: u64,
    changed: (i64, i64),
}
fn stamp(path: &Path) -> io::Result<Option<Version>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => Ok(Some(Version {
            modified: meta.modified()?,
            inode: meta.ino(),
            length: meta.len(),
            changed: (meta.ctime(), meta.ctime_nsec()),
        })),
        Ok(_) => Err(io::Error::other("Expected a regular file")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}
impl Files {
    fn register(&mut self, path: PathBuf) -> Result<Entry, String> {
        let modified = stamp(&path).map_err(|e| e.to_string())?;
        let name = path
            .file_name()
            .ok_or("Missing filename")?
            .to_string_lossy()
            .into_owned();
        let id = self.docs.len();
        self.docs.push(Document {
            path,
            stamp: modified,
        });
        Ok(Entry { id, name })
    }
}
impl Document {
    fn save(&mut self, bytes: &[u8]) -> io::Result<()> {
        let mut tmp = tempfile::NamedTempFile::new_in(
            self.path.parent().ok_or(io::ErrorKind::InvalidInput)?,
        )?;
        tmp.write_all(bytes)?;
        if self.stamp.is_some() {
            tmp.as_file()
                .set_permissions(fs::metadata(&self.path)?.permissions())?;
        }
        tmp.as_file().sync_all()?;
        if stamp(&self.path)? != self.stamp {
            return Err(io::Error::other("File changed on disk. Use Save As."));
        }
        if self.stamp.is_some() {
            let backup = self.path.with_file_name(format!(
                ".{}.bkp",
                self.path.file_name().unwrap().to_string_lossy()
            ));
            stamp(&backup)?;
            let mut previous = tempfile::NamedTempFile::new_in(self.path.parent().unwrap())?;
            io::copy(&mut fs::File::open(&self.path)?, &mut previous)?;
            previous.as_file().sync_all()?;
            if stamp(&self.path)? != self.stamp {
                return Err(io::Error::other("File changed during backup. Use Save As."));
            }
            previous.persist(backup)?;
            tmp.persist(&self.path)?;
        } else {
            tmp.persist_noclobber(&self.path)?;
        }
        self.stamp = stamp(&self.path)?;
        Ok(())
    }
}
#[tauri::command]
async fn pick(
    name: Option<String>,
    window: WebviewWindow,
    store: State<'_, Store>,
) -> Result<Option<Entry>, String> {
    let dialog = rfd::AsyncFileDialog::new();
    let selected = if let Some(name) = name {
        let name = Path::new(&name)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Invalid filename")?;
        dialog.set_file_name(name).save_file().await
    } else {
        dialog.pick_file().await
    };
    selected
        .map(|file| editor(&mut store.lock().unwrap(), &window)?.register(file.path().to_owned()))
        .transpose()
}
#[tauri::command]
fn read_document(
    id: usize,
    window: WebviewWindow,
    store: State<Store>,
) -> Result<serde_json::Value, String> {
    let mut map = store.lock().unwrap();
    let files = editor(&mut map, &window)?;
    let doc = files.docs.get(id).ok_or("Unknown document")?;
    let current = stamp(&doc.path).map_err(|e| e.to_string())?;
    let data = if current.is_none() && doc.stamp.is_none() {
        vec![]
    } else {
        fs::read(&doc.path).map_err(|e| e.to_string())?
    };
    let modified = current
        .map(|v| v.modified)
        .unwrap_or(UNIX_EPOCH)
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    Ok(serde_json::json!({"modified":modified,"data":STANDARD.encode(data)}))
}
#[tauri::command]
fn write_document(
    id: usize,
    data: String,
    window: WebviewWindow,
    store: State<Store>,
) -> Result<(), String> {
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    editor(&mut store.lock().unwrap(), &window)?
        .docs
        .get_mut(id)
        .ok_or("Unknown document")?
        .save(&bytes)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn changed(id: usize, window: WebviewWindow, store: State<Store>) -> Result<bool, String> {
    let mut map = store.lock().unwrap();
    let files = editor(&mut map, &window)?;
    let doc = files.docs.get(id).ok_or("Unknown document")?;
    Ok(stamp(&doc.path).map_err(|e| e.to_string())? != doc.stamp)
}
#[tauri::command]
fn ready(
    window: WebviewWindow,
    store: State<Store>,
) -> Result<(Option<Entry>, Option<Snapshot>), String> {
    let mut map = store.lock().unwrap();
    let files = editor(&mut map, &window)?;
    files.ready = true;
    Ok((
        files.pending.take(),
        Draft::load(&mut files.draft).map_err(|e| e.to_string())?,
    ))
}
#[tauri::command]
fn snapshot(
    window: WebviewWindow,
    store: State<Store>,
    data: Option<Snapshot>,
    preserve: Option<bool>,
) -> Result<(), String> {
    let mut map = store.lock().unwrap();
    let files = editor(&mut map, &window)?;
    if let Some(data) = data {
        Draft::write(&drafts(window.app_handle()), &mut files.draft, data)
    } else if preserve == Some(true) {
        files.draft = None;
        Ok(())
    } else {
        files.draft.take().map_or(Ok(()), Draft::clear)
    }
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn set_title(window: WebviewWindow, title: String) {
    let _ = window.set_title(&title);
}
#[tauri::command]
fn report(message: String) {
    if cfg!(debug_assertions) || std::env::var_os("DRAWIO_DIAGNOSTICS").is_some() {
        eprintln!("{message}");
    }
}
#[tauri::command]
async fn close_choice(window: WebviewWindow, title: String) -> String {
    let result = rfd::AsyncMessageDialog::new()
        .set_parent(&window)
        .set_title("是否保存更改？")
        .set_description(title)
        .set_buttons(rfd::MessageButtons::YesNoCancelCustom(
            "保存".into(),
            "不保存".into(),
            "取消".into(),
        ))
        .show()
        .await;
    match result {
        rfd::MessageDialogResult::Custom(v) if v == "保存" => "save",
        rfd::MessageDialogResult::Custom(v) if v == "不保存" => "discard",
        _ => "cancel",
    }
    .into()
}
#[tauri::command]
fn close_editor(window: WebviewWindow) -> Result<(), String> {
    window.destroy().map_err(|e| e.to_string())
}
fn open_editor(
    app: &tauri::AppHandle,
    path: Option<PathBuf>,
    draft: Option<Draft>,
) -> Result<(), String> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let mut config = app.config().app.windows[0].clone();
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    if n > 0 {
        config.label = format!("editor-{n}");
    }
    let mut files = Files {
        draft,
        ..Default::default()
    };
    if let Some(path) = path {
        files.pending = Some(files.register(path)?);
    }
    app.state::<Store>()
        .lock()
        .unwrap()
        .insert(config.label.clone(), files);
    if let Err(e) = tauri::WebviewWindowBuilder::from_config(app, &config).and_then(|b| b.build()) {
        app.state::<Store>().lock().unwrap().remove(&config.label);
        return Err(e.to_string());
    }
    Ok(())
}
#[tauri::command]
async fn new_window(app: tauri::AppHandle) -> Result<(), String> {
    open_editor(&app, None, None)
}
#[tauri::command]
async fn open_window(window: WebviewWindow) -> Result<(), String> {
    if let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .pick_file()
        .await
    {
        open_editor(window.app_handle(), Some(file.path().to_owned()), None)?;
    }
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .menu(menu::build)
        .on_menu_event(menu::dispatch)
        .manage(Store::default())
        .setup(|app| {
            for path in std::env::args_os()
                .skip(1)
                .map(PathBuf::from)
                .filter(|p| p.is_file())
            {
                if let Err(e) = open_editor(app.handle(), Some(path), None) {
                    eprintln!("{e}")
                }
            }
            for draft in Draft::recover(&drafts(app.handle()))? {
                open_editor(app.handle(), None, Some(draft))?;
            }
            if app.webview_windows().is_empty() {
                open_editor(app.handle(), None, None)?;
            }
            Ok(())
        })
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation")
                .on_navigation(|_, url| {
                    url.scheme() == "tauri"
                        && url.host_str() == Some("localhost")
                        && matches!(url.path(), "/" | "/index.html")
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            export::local_fonts,
            export::print_preview,
            #[cfg(debug_assertions)]
            menu::test_select_all,
            #[cfg(debug_assertions)]
            menu::test_clipboard,
            pick,
            read_document,
            write_document,
            changed,
            ready,
            report,
            set_title,
            snapshot,
            close_choice,
            new_window,
            open_window,
            close_editor
        ])
        .on_window_event(|window, event| {
            let state = window.state::<Store>();
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if state
                        .lock()
                        .unwrap()
                        .get(window.label())
                        .is_some_and(|f| f.ready)
                    {
                        api.prevent_close();
                        if let Some(w) = window.get_webview_window(window.label()) {
                            let _ = w.eval("window.desktopClose()");
                        }
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    state.lock().unwrap().remove(window.label());
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("build app")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. } => {
                for w in app.webview_windows().into_values() {
                    if app
                        .state::<Store>()
                        .lock()
                        .unwrap()
                        .get(w.label())
                        .is_some_and(|f| f.ready)
                    {
                        api.prevent_exit();
                        let _ = w.eval("window.desktopClose()");
                    }
                }
            }
            tauri::RunEvent::Opened { urls } => {
                for path in urls.iter().filter_map(|u| u.to_file_path().ok()) {
                    if let Err(e) = open_editor(app, Some(path), None) {
                        eprintln!("{e}")
                    }
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_and_detect_concurrent_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("中文.drawio");
        let mut files = Files::default();
        let entry = files.register(path.clone()).unwrap();
        let doc = &mut files.docs[entry.id];
        doc.save(b"first").unwrap();
        doc.save(b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(
            fs::read(dir.path().join(".中文.drawio.bkp")).unwrap(),
            b"first"
        );
        fs::write(&path, b"external").unwrap();
        fs::File::open(&path)
            .unwrap()
            .set_modified(UNIX_EPOCH)
            .unwrap();
        assert!(doc.save(b"stale").is_err());
        assert_eq!(fs::read(path).unwrap(), b"external");
    }

    #[test]
    fn unsafe_backup_aborts_save() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("safe.drawio");
        fs::write(&path, b"original").unwrap();
        let mut files = Files::default();
        files.register(path.clone()).unwrap();
        std::os::unix::fs::symlink(&path, dir.path().join(".safe.drawio.bkp")).unwrap();
        assert!(files.docs[0].save(b"replacement").is_err());
        assert_eq!(fs::read(path).unwrap(), b"original");
    }

    #[test]
    fn cancelled_new_file_leaves_nothing_and_existing_files_are_not_clobbered() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new.drawio");
        let mut files = Files::default();
        let entry = files.register(path.clone()).unwrap();
        assert!(!path.exists());
        fs::write(&path, b"existing").unwrap();
        assert!(files.docs[entry.id].save(b"new").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"existing");
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(files.register(link).is_err());
    }
}
