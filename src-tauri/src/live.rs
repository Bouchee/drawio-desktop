use crate::live_ipc::{address, check, QUERIES};
use std::{
    io::{self, Read, Write},
    os::unix::net::{UnixListener, UnixStream},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Focus(pub Mutex<Vec<String>>);

impl Focus {
    pub fn record(&self, label: &str) {
        let mut order = self.0.lock().unwrap();
        order.retain(|old| old != label);
        order.push(label.to_owned());
    }
}

pub fn start(app: AppHandle) -> io::Result<()> {
    let path = address()?;
    let listener = match UnixListener::bind(&path) {
        Err(e) if e.kind() == io::ErrorKind::AddrInUse => {
            match UnixStream::connect(&path) {
                Err(e) if e.kind() == io::ErrorKind::ConnectionRefused => {
                    std::fs::remove_file(&path)?
                }
                _ => return Err(e),
            }
            UnixListener::bind(path)?
        }
        result => result?,
    };
    // Bound concurrent socket waits. Each edit still runs synchronously in its webview.
    for _ in 0..4 {
        let listener = listener.try_clone()?;
        let app = app.clone();
        std::thread::Builder::new()
            .name("drawio-live".into())
            .spawn(move || {
                for mut stream in listener.incoming().flatten() {
                    let response = serve(&app, &mut stream).unwrap_or_else(|error| {
                        serde_json::json!({"error":error.to_string()}).to_string()
                    });
                    let _ = stream.write_all(response.as_bytes());
                }
            })?;
    }
    Ok(())
}

fn serve(app: &AppHandle, stream: &mut UnixStream) -> Result<String, Box<dyn std::error::Error>> {
    check(stream, "drawio-mcp")?;
    stream.set_read_timeout(Some(Duration::from_secs(1)))?;
    let mut query = [0u8; 1];
    stream.read_exact(&mut query)?;
    let name = QUERIES
        .get(query[0] as usize)
        .ok_or("Unknown editor operation")?;
    let mut bytes = Vec::new();
    stream
        .take(crate::live_ipc::MAX_ARGS as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > crate::live_ipc::MAX_ARGS {
        return Err("Editor request too large".into());
    }
    let args = serde_json::from_slice::<serde_json::Value>(&bytes)?;
    if !args.is_object() {
        return Err("Expected editor arguments".into());
    }
    dispatch(app, name, args).map_err(Into::into)
}

fn dispatch(app: &AppHandle, name: &str, args: serde_json::Value) -> Result<String, String> {
    let label = app
        .state::<Focus>()
        .0
        .lock()
        .unwrap()
        .last()
        .cloned()
        .ok_or("Focus an editor window first")?;
    let editor = app.get_webview_window(&label).ok_or("Editor closed")?;
    let (tx, rx) = mpsc::channel();
    // Parse data separately so even special keys and quoted labels stay inert.
    let data = serde_json::to_string(&args.to_string()).map_err(|e| e.to_string())?;
    let expires = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        + 3500;
    editor
        .eval_with_callback(
            format!("JSON.stringify(window.desktopLive?.('{name}', JSON.parse({data}), {expires}) ?? null)"),
            move |value| {
                let _ = tx.send(value);
            },
        )
        .map_err(|e| e.to_string())?;
    let reply = rx
        .recv_timeout(Duration::from_secs(4))
        .map_err(|_| "Editor not responding")?;
    // WKWebView only bridges a string, never an arbitrary editor object.
    let reply: String = serde_json::from_str(&reply).map_err(|_| "Invalid response from editor")?;
    if reply == "null" {
        return Err("Editor not ready".into());
    }
    Ok(reply)
}
