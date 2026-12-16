# draw.io Tauri MCP

This directory contains the stdio tool server and shared modules from
[jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp/tree/8b465de)
with the macOS adapter from Bouchee/drawio-mcp ee325e5. See LICENSE.
The desktop build does not require Node dependencies from this directory.

From the repository root, with draw.io Tauri installed, run

```sh
cd mcp/mcp-tool-server
npm ci --ignore-scripts
npm run copy-shared
npm test
DRAWIO_TARGET=tauri node src/index.js
```

To register the local override for an existing Magpie drawio server, run
from that same server directory

```sh
magpie library mcp here drawio /usr/bin/env DRAWIO_TARGET=tauri "$(command -v node)" "$PWD/src/index.js"
```

Use `magpie library mcp here drawio off` to restore the synced command.

## Update from upstream

From a clean full clone run `./mcp/update.sh` at the repository root.
The command fetches jgraph/drawio-mcp main and merges only the server,
shared code, license and tool documentation with Git subtree. It creates
local commits when files change. Resolve conflicts and run `git merge --continue`
or cancel with `git merge --abort`. Keep the merge history when pushing.
Review changes and repeat the install, copy and test steps above before restarting
the server. A direct subtree pull of the full upstream would import unrelated apps.
The editor in drawio/ remains a separate submodule.
