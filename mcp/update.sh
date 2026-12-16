#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
test -z "$(git status --porcelain)" || { echo "Commit or stash changes first." >&2; exit 1; }
url=https://github.com/jgraph/drawio-mcp.git
git remote get-url mcp-upstream >/dev/null 2>&1 || git remote add mcp-upstream "$url"
test "$(git remote get-url mcp-upstream)" = "$url" || { echo "Unexpected mcp-upstream URL" >&2; exit 1; }
git fetch --no-tags mcp-upstream main
tip=$(git rev-parse FETCH_HEAD)
base=$(git log HEAD --format=%H --grep='^Filtered jgraph/drawio-mcp at [0-9a-f]*$' -1)
test -n "$base" || { echo "Missing MCP baseline. Use a full clone." >&2; exit 1; }
old=$(git show -s --format=%s "$base" | awk '{print $NF}')
git merge-base --is-ancestor "$old" "$tip" || { echo "Review rewritten upstream history." >&2; exit 1; }

# Keep the original layout for relative imports, but exclude unrelated apps and plugins.
for path in LICENSE shared mcp-tool-server/src/index.js mcp-tool-server/src/pages.js mcp-tool-server/vendor; do
  git cat-file -e "$tip:$path"
done
tree=$(
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp/index" "$tmp/files"; rmdir "$tmp"' EXIT
  export GIT_INDEX_FILE="$tmp/index"
  # Follow selected source paths, never the old npm entry points or browser tests.
  set -- LICENSE shared mcp-tool-server/vendor mcp-tool-server/AGENTS.md mcp-tool-server/CLAUDE.md
  for file in mcp/mcp-tool-server/src/*.js mcp/mcp-tool-server/test/*.test.js; do
    set -- "$@" "${file#mcp/}"
  done
  git ls-tree -r "$tip" -- "$@" >"$tmp/files"
  git update-index --index-info <"$tmp/files"
  git write-tree
)
if test "$old" = "$tip" || test "$tree" = "$(git rev-parse "$base^{tree}")"; then
  echo "MCP files are current at $tip"
  exit 0
fi
next=$(git commit-tree "$tree" -p "$base" -m "Filtered jgraph/drawio-mcp at $tip" -m "Include the drawing modules, algorithm tests, shared sources and license.")
git subtree merge --prefix=mcp -m "Update draw.io MCP from $tip

Merge the filtered upstream snapshot with local Tauri changes." "$next"
