use super::Result;
use serde_json::Value;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
    time::timeout,
};

pub struct Worker {
    process: Child,
    replies: BufReader<ChildStdout>,
}

impl Worker {
    pub fn start(bin: &Path) -> Result<Self> {
        let resources = bin
            .parent()
            .ok_or("missing Contents")?
            .join("Resources/mcp");
        let mut process = Command::new(bin.join("drawio-js"))
            .arg(resources.join("worker.mjs"))
            .env_clear()
            .env("DRAWIO_ELK_URL", resources.join("drawio-elk.min.js"))
            .env("DRAWIO_ROUTING_URL", resources.join("libavoid-routing.js"))
            .env("DRAWIO_NATIVE_WORKER", "1")
            .env("DRAWIO_TARGET", "tauri")
            .env("DRAWIO_LIVE_EDITOR", "off")
            .env(
                "DRAWIO_SHAPE_INDEX_URL",
                resources.join("search-index.json"),
            )
            .env("DRAWIO_ICON_SERVICE_URL", "off")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let replies = BufReader::new(process.stdout.take().ok_or("missing worker output")?);
        Ok(Self { process, replies })
    }

    pub fn exited(&mut self) -> Result<bool> {
        Ok(self.process.try_wait()?.is_some())
    }

    pub async fn call(&mut self, request: Value) -> Result<Value> {
        let mut data = serde_json::to_vec(&request)?;
        data.push(b'\n');
        timeout(Duration::from_secs(90), async {
            self.process
                .stdin
                .as_mut()
                .ok_or("missing worker input")?
                .write_all(&data)
                .await?;
            let mut line = String::new();
            if self.replies.read_line(&mut line).await? == 0 {
                return Err("Drawing worker exited before responding".into());
            }
            Ok(serde_json::from_str(&line)?)
        })
        .await?
    }
}
