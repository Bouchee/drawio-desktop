use rmcp::{model::*, service::RequestContext, ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::Value;
use std::{env, io::Write, path::PathBuf, process::Stdio, time::Duration};
use tokio::{io::AsyncWriteExt, process::Command, sync::Mutex, time::timeout};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

struct Host {
    bin: PathBuf,
    tools: Vec<Tool>,
    // The page tools read, modify, then replace a file. Serialize jobs per session.
    jobs: Mutex<()>,
}

impl Host {
    async fn worker(&self, request: Value) -> Result<Value> {
        let resources = self
            .bin
            .parent()
            .ok_or("missing Contents")?
            .join("Resources/mcp");
        let mut child = Command::new(self.bin.join("drawio-js"))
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
        child
            .stdin
            .take()
            .ok_or("missing worker input")?
            .write_all(&serde_json::to_vec(&request)?)
            .await?;
        let output = timeout(Duration::from_secs(90), child.wait_with_output()).await??;
        if !output.status.success() {
            return Err(format!("Drawing worker exited with {}", output.status).into());
        }
        Ok(serde_json::from_slice(&output.stdout)?)
    }

    async fn run(&self, request: CallToolRequestParams) -> Result<CallToolResult> {
        let _guard = self.jobs.lock().await;
        let mermaid = request.name == "open_drawio_mermaid";
        let result = self.worker(serde_json::to_value(request)?).await?;
        let Some(data) = result["diagram"].as_str() else {
            return Ok(serde_json::from_value(result)?);
        };
        let folder = env::home_dir()
            .ok_or("missing home directory")?
            .join("Drawio MCP");
        std::fs::create_dir_all(&folder)?;
        let mut file = tempfile::Builder::new()
            .prefix("diagram-")
            .suffix(if mermaid { ".mmd" } else { ".drawio" })
            .tempfile_in(folder)?;
        file.write_all(data.as_bytes())?;
        let (_, path) = file.keep()?;
        let app = self
            .bin
            .ancestors()
            .nth(2)
            .ok_or("missing application bundle")?;
        let status = Command::new("/usr/bin/open")
            .arg("-a")
            .arg(app)
            .arg(&path)
            .stdout(Stdio::null())
            .status()
            .await?;
        let mut text = format!("Sent to draw.io Tauri: {}", path.display());
        if !status.success() {
            return Err(format!("Could not open Tauri. Saved {}", path.display()).into());
        }
        if mermaid {
            text.push_str("\nSave the imported diagram as .drawio before editing pages.");
        }
        for note in result["notes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            text.push('\n');
            text.push_str(note);
        }
        Ok(CallToolResult::success(vec![ContentBlock::text(text)]))
    }
}

impl ServerHandler for Host {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("drawio-mcp", env!("CARGO_PKG_VERSION")))
    }
    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.iter().find(|t| t.name == name).cloned()
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(self.tools.clone()))
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() {
            return Err(ErrorData::invalid_params("Unknown draw.io tool", None));
        }
        Ok(self
            .run(request)
            .await
            .unwrap_or_else(|err| CallToolResult::error(vec![ContentBlock::text(err.to_string())]))
            .into())
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let mut host = Host {
        bin: env::current_exe()?
            .parent()
            .ok_or("missing executable directory")?
            .to_owned(),
        tools: Vec::new(),
        jobs: Mutex::new(()),
    };
    host.tools = serde_json::from_value(host.worker(Value::Null).await?)?;
    host.serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}
