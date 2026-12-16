use rmcp::{model::*, service::RequestContext, ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::Value;
mod pages;
use std::{env, io::Write, path::PathBuf, process::Stdio};
#[path = "../../../src-tauri/src/document.rs"]
mod document;
mod live;
#[path = "../../../src-tauri/src/live_ipc.rs"]
mod live_ipc;
mod worker;
use tokio::{process::Command, sync::Mutex};
use worker::Worker;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

struct Host {
    bin: PathBuf,
    tools: Vec<Tool>,
    // The page tools read, modify, then replace a file. Serialize jobs per session.
    jobs: Mutex<Session>,
}

struct Session {
    worker: Option<Worker>,
    seen: pages::Reads,
}

impl Host {
    async fn run(&self, request: CallToolRequestParams) -> Result<CallToolResult> {
        if let Some(index) = live_ipc::QUERIES
            .iter()
            .position(|name| *name == request.name)
        {
            if index < 3
                && request
                    .arguments
                    .as_ref()
                    .is_some_and(|args| !args.is_empty())
            {
                return Err("Live reads take no arguments".into());
            }
            return tokio::task::spawn_blocking(move || {
                live::query(index, Value::Object(request.arguments.unwrap_or_default()))
            })
            .await?;
        }
        let mut session = self.jobs.lock().await;
        let name = request.name.to_string();
        let mermaid = name == "open_drawio_mermaid";
        let mut job = serde_json::to_value(request)?;
        let create = name == "create_drawio_file";
        let mut file = None;
        if matches!(
            name.as_str(),
            "list_pages" | "get_page" | "set_page" | "create_drawio_file"
        ) {
            let path = job["arguments"]["path"].take();
            let path = std::path::absolute(path.as_str().ok_or("Missing file path")?)?;
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if ext != "drawio" && (create || ext != "xml") {
                return Err("Unsupported diagram extension".into());
            }
            let path = path
                .parent()
                .ok_or("Missing parent")?
                .canonicalize()?
                .join(path.file_name().ok_or("Missing filename")?);
            let baseline = if create {
                if document::stamp(&path)?.is_some() {
                    return Err("File already exists".into());
                }
                None
            } else {
                let bytes = document::snapshot(&path)?.1.ok_or("Missing diagram")?;
                if name == "set_page" {
                    let xml = job["arguments"]["content"]
                        .as_str()
                        .ok_or("Missing page XML")?;
                    pages::validate(xml.trim(), "mxGraphModel")?;
                }
                job["document"] = Value::String(std::str::from_utf8(&bytes)?.to_owned());
                Some(bytes)
            };
            file = Some((path, baseline));
        }
        // Cancellation or a broken pipe drops the worker, so a stale reply cannot
        // be consumed by the next caller. Never replay a failed request.
        if let Some(worker) = &mut session.worker {
            if worker.exited()? {
                session.worker = None;
            }
        }
        let mut worker = match session.worker.take() {
            Some(w) => w,
            None => Worker::start(&self.bin)?,
        };
        let result = worker.call(job).await?;
        session.worker = Some(worker);
        if result["isError"] == true {
            return Ok(serde_json::from_value(result)?);
        }
        if let Some((path, baseline)) = file {
            let mut changed_page = None;
            if name == "get_page" || name == "set_page" {
                let index = result["page"].as_u64().ok_or("Missing page index")? as usize;
                let offset = result["offset"].as_u64().ok_or("Missing page offset")? as usize;
                let bytes = baseline.as_deref().ok_or("Missing diagram snapshot")?;
                if name == "get_page" {
                    let reply = serde_json::from_value(result["reply"].clone())?;
                    session.seen.record(path, bytes, index, offset)?;
                    return Ok(reply);
                }
                session.seen.check(&path, bytes, index, offset)?;
                changed_page = Some(index);
            }
            if create || name == "set_page" {
                let xml = result["write"]
                    .as_str()
                    .ok_or("Missing transformed diagram")?;
                if let Some(expanded) = result["expanded"].as_str() {
                    roxmltree::Document::parse(xml).map_err(|e| format!("Invalid XML: {e}"))?;
                    pages::validate(expanded, "mxfile")?;
                } else {
                    pages::validate(xml, "mxfile")?;
                }
                document::commit(&path, baseline.as_deref(), xml.as_bytes(), true)?;
                session.seen.committed(&path, changed_page);
                let mut text = if create {
                    format!("Created {}", path.display())
                } else {
                    format!("Updated page {} in {}", result["page"], path.display())
                };
                append_notes(&mut text, &result);
                return Ok(CallToolResult::success(vec![ContentBlock::text(text)]));
            }
            return Ok(serde_json::from_value(result)?);
        }
        let Some(data) = result["diagram"].as_str() else {
            return Ok(serde_json::from_value(result)?);
        };
        if !mermaid {
            pages::validate(data, "mxfile")?;
        }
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
        append_notes(&mut text, &result);
        Ok(CallToolResult::success(vec![ContentBlock::text(text)]))
    }
}

fn append_notes(text: &mut String, result: &Value) {
    for note in result["notes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        text.push('\n');
        text.push_str(note);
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
    let bin = env::current_exe()?
        .canonicalize()?
        .parent()
        .ok_or("missing executable directory")?
        .to_owned();
    let mut worker = Worker::start(&bin)?;
    let mut tools: Vec<Tool> = serde_json::from_value(worker.call(Value::Null).await?)?;
    tools.extend(live::tools()?);
    let host = Host {
        bin,
        tools,
        jobs: Mutex::new(Session {
            worker: Some(worker),
            seen: pages::Reads::default(),
        }),
    };
    host.serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}
