# draw.io Tauri MCP

This directory contains the stdio tool server and shared modules from
[jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp/tree/8b465de)
with the macOS adapter from Bouchee/drawio-mcp ee325e5. See LICENSE.
The packaged server runs over stdio. The Rust host uses rmcp to negotiate the
protocol, expose tools, serialize requests and open generated files with its
containing app. The Rust host shares snapshot, locking, backup and atomic commit code
with the desktop editor. A session reuses one private Node.js worker for
in-memory page transformations and upstream drawing algorithms. It loads ELK, libavoid and the
shape index locally. Remote icon lookup is disabled. The browser-only live
selection extension is excluded. No system Node.js installation is required.

## Configure a client

After installing the built app, use its absolute path as a single command.

```json
{
  "mcpServers": {
    "drawio": {
      "command": "/Applications/draw.io Tauri.app/Contents/MacOS/drawio-mcp",
      "args": []
    }
  }
}
```

For an existing Magpie drawio entry, set the local override after installation.

```sh
magpie library mcp here drawio "/Applications/draw.io Tauri.app/Contents/MacOS/drawio-mcp"
```

The open tools save XML and CSV diagrams or Mermaid sources under
`~/Drawio MCP`. Save imported Mermaid as .drawio before editing pages.
The create and page tools can write local files with your account permissions.
Only configure the service in trusted clients.

## Development

Run `npm run build` at the repository root to package the complete app.
Test the installed bundle with `python3 mcp/native/smoke.py "/Applications/draw.io Tauri.app"`.
The optional `--open` flag opens three temporary examples and checks their
exported SVG geometry and text. Add `--restart` to stop the test worker and
verify that the same host starts a new one.
Use the following commands to test or start the legacy JavaScript server.

```sh
cd mcp/mcp-tool-server
npm ci --ignore-scripts
npm run copy-shared
npm test
DRAWIO_TARGET=tauri node src/index.js
```

Use `magpie library mcp here drawio off` to restore the synced command.

## Update from upstream

From a clean full clone run `./mcp/update.sh` at the repository root.
The command fetches jgraph/drawio-mcp main and merges only the server,
shared code, license and tool documentation with Git subtree. It creates
local commits when files change. Resolve conflicts and run `git merge --continue`
or cancel with `git merge --abort`. Keep the merge history when pushing.
Review changes, retest and rebuild the app. The pinned shape index in
`native/bundle.py` is updated separately. A direct subtree pull of the full upstream would import unrelated apps.
The editor in drawio/ remains a separate submodule.
