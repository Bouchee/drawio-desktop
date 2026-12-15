use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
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
    pending: Vec<Entry>,
    ready: bool,
}
type Store = Mutex<Files>;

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
async fn pick(name: Option<String>, store: State<'_, Store>) -> Result<Option<Entry>, String> {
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
        .map(|file| store.lock().unwrap().register(file.path().to_owned()))
        .transpose()
}
#[tauri::command]
fn read_document(id: usize, store: State<Store>) -> Result<serde_json::Value, String> {
    let files = store.lock().unwrap();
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
fn write_document(id: usize, data: String, store: State<Store>) -> Result<(), String> {
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    store
        .lock()
        .unwrap()
        .docs
        .get_mut(id)
        .ok_or("Unknown document")?
        .save(&bytes)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn changed(id: usize, store: State<Store>) -> Result<bool, String> {
    let files = store.lock().unwrap();
    let doc = files.docs.get(id).ok_or("Unknown document")?;
    Ok(stamp(&doc.path).map_err(|e| e.to_string())? != doc.stamp)
}
#[tauri::command]
fn ready(store: State<Store>) -> Vec<Entry> {
    let mut files = store.lock().unwrap();
    files.ready = true;
    std::mem::take(&mut files.pending)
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
async fn close_editor(window: WebviewWindow, warning: Option<String>) {
    if let Some(message) = warning {
        let result = rfd::AsyncMessageDialog::new()
            .set_level(rfd::MessageLevel::Warning)
            .set_title("draw.io Tauri")
            .set_description(message)
            .set_buttons(rfd::MessageButtons::OkCancel)
            .show()
            .await;
        if result != rfd::MessageDialogResult::Ok {
            return;
        }
    }
    let _ = window.destroy();
}
fn main() {
    let mut files = Files::default();
    for path in std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .filter(|p| p.is_file())
    {
        if let Ok(entry) = files.register(path) {
            files.pending.push(entry);
        }
    }
    tauri::Builder::default()
        .manage(Mutex::new(files))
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
            pick,
            read_document,
            write_document,
            changed,
            ready,
            report,
            set_title,
            close_editor
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<Store>().lock().unwrap().ready {
                    api.prevent_close();
                    let _ = window
                        .get_webview_window("main")
                        .unwrap()
                        .eval("window.desktopClose()");
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("build app")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { ref api, .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    if app.state::<Store>().lock().unwrap().ready {
                        api.prevent_exit();
                        let _ = window.eval("window.desktopClose()");
                    }
                }
            }
            if let tauri::RunEvent::Opened { urls } = event {
                let state = app.state::<Store>();
                let mut files = state.lock().unwrap();
                for path in urls.iter().filter_map(|u| u.to_file_path().ok()) {
                    if let Ok(entry) = files.register(path) {
                        if files.ready {
                            let _ = app.get_webview_window("main").unwrap().eval(format!(
                                "window.desktopOpen({})",
                                serde_json::to_string(&entry).unwrap()
                            ));
                        } else {
                            files.pending.push(entry);
                        }
                    }
                }
            }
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
