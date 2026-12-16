# draw.io Tauri MCP

The Rust executable is the only MCP entry point. The private JavaScript
worker uses drawing algorithms from [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp)
under the included Apache license. It uses Node built-ins for page compression.
The packaged server runs over stdio. The Rust host uses rmcp to negotiate the
protocol, expose tools, serialize requests and open generated files with its
containing app. The Rust host shares snapshot, locking, backup and atomic commit code
with the desktop editor. A session reuses one private Node.js worker for
in-memory page transformations and upstream drawing algorithms. It loads ELK, libavoid and the
shape index locally. Remote icon lookup is disabled. The browser-only live
selection extension is excluded. No system Node.js installation is required.

## Live canvas reads (0.3.0)

The bundled host adds three read-only tools with empty arguments. They query the
last focused editor in the same installation. `get_active_document` returns
the title, path if saved, page, dirty flag and editing state. `get_current_page`
adds live mxGraphModel XML. `get_selection` adds selected IDs, labels, parents
and connector endpoints. Finish typing a label to commit it to the graph model.
An unavailable editor returns an error. Disk page tools still read saved files.

## Live edits (0.4.0)

Use the revision returned by a live read on every edit. Insert rectangles with
`insert_cells` (cells with label, x and y), move, resize, recolor or relabel
vertices with `update_cells` (cells with id and changed fields), and connect
vertices with `connect_cells` (source and target IDs). Use the returned revision
for the next operation. `undo` only reverts the most recent MCP transaction if
still on top. A new edit, changed target, or time-out requires a fresh read.
Normal editor autosave applies. Test these operations with the isolated fixture.

The editor accepts seven fixed operations over a user-private Unix socket.
Each endpoint checks the peer UID and sibling executable path. Any client allowed
to run the bundled MCP may read and change unsaved diagrams. Only enable it for trusted clients.
No remote port or arbitrary script parameter is exposed.

After building, run `python3 mcp/native/live_test.py "$app"` from the repository
root to exercise unsaved changes in an isolated test editor.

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

## Safe page edits

Before each `set_page`, read that page with `get_page` in the same connection.
A list or a read of a different page does not refresh the target. If the target
or file metadata changes, read it again and reconcile edits. The host checks
the current disk snapshot again at commit. Page writes check both the XML
envelope and expanded page XML before replacing a file or its backup.

Run `python3 mcp/native/page_test.py "$app"` to test two independent clients.
The DMG build also runs these tests.

## Development

Run `npm run build` at the repository root to package the complete app.
Test the installed bundle with `python3 mcp/native/smoke.py "/Applications/draw.io Tauri.app"`.
The `--symlink` flag launches the host through a temporary symbolic link.
The optional `--open` flag opens three temporary examples and checks their
exported SVG geometry and text. Add `--restart` to stop the test worker and
verify that the same host starts a new one.
Run the drawing tests with `npm --prefix mcp test` or
`node --test mcp/mcp-tool-server/test/*.test.js`. The worker uses the shared
source directory directly. It needs no npm install or npm publishing credentials.

Use `magpie library mcp here drawio off` to restore the synced command.

## Update from upstream

From a clean full clone run `./mcp/update.sh` at the repository root.
The command fetches jgraph/drawio-mcp main and merges the shared algorithms, vendor files, license and
retained JavaScript sources and tests with Git subtree. It creates
local commits when files change. Resolve conflicts and run `git merge --continue`
or cancel with `git merge --abort`. Keep the merge history when pushing.
Review changes to the local adapter and rerun the tests before rebuilding.
New upstream worker files outside shared/ and vendor/ require explicit review.
The standalone JS MCP server, its package manifests and the browser editor
are excluded. The pinned shape index in
`native/bundle.py` is updated separately. A direct subtree pull of the full upstream would import unrelated apps.
The editor in drawio/ remains a separate submodule.
