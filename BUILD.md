# Building on Apple Silicon

## Prerequisites

- An Apple Silicon Mac with Xcode Command Line Tools, Git, Rust stable and Node.js with npm.
- The official [draw.io 32.8.8 macOS app](https://github.com/jgraph/drawio-desktop/releases/tag/v32.8.8).
  Copy `draw.io.app` from the disk image to `/Applications`.

The public editor sources omit the Fusion theme. The build verifies the official
app's signature, version and resource hashes before copying the required frontend
files and the HTML export module into the local build. The source release contains no extracted Fusion files.
If the official app is elsewhere, set `DRAWIO_FUSION_APP` to its full `.app` path.

The current branch also requires [uv](https://docs.astral.sh/uv/) for DMG packaging.
It runs the pinned version of dmgbuild in an isolated environment.

## Get the source

For the current branch, follow the [README](README.md).
For the 32.8.8 MCP preview source archive, verify SHA256SUMS, extract the archive
and fetch the matching editor before proceeding to **Build and run**.

```sh
shasum -a 256 -c SHA256SUMS
tar -xzf drawio-tauri-32.8.8-mcp-preview.2-source.tar.gz
cd drawio-tauri-32.8.8-mcp-preview.2
git clone --depth 1 --branch v32.8.8 https://github.com/jgraph/drawio.git drawio
test "$(git -C drawio rev-parse HEAD)" = 2b09b3e228467cb4b74c2318ad364d5542ec76fb
```

The packaging step builds the locked Rust MCP crate, installs locked npm
dependencies without lifecycle scripts and verifies SHA-256 digests of the
Node.js 24.24.0 ARM64 distribution and upstream shape index. Network access
is required on the first build. The package includes the runtime license.
The app is signed again after installing the helpers. The stdio smoke test
runs before DMG creation.

### Older preview
 The two methods below
reproduce Preview 1, which builds the application bundle only.
Preview 1 requires the matching official 32.8.0 app.

### Git checkout

```sh
git clone --branch tauri-v32.8.0-preview.1 --recurse-submodules --shallow-submodules \
  https://github.com/Bouchee/drawio-desktop.git
cd drawio-desktop
```

### Release archive

Download the named source archive, `BUILD.md` and `SHA256SUMS` from the
[preview release](https://github.com/Bouchee/drawio-desktop/releases/tag/tauri-v32.8.0-preview.1)
into the same directory. GitHub's automatic archives have different checksums.
The archive omits the editor submodule. Fetch it after extraction.

```sh
shasum -a 256 -c SHA256SUMS
tar -xzf drawio-tauri-32.8.0-preview.1-source.tar.gz
cd drawio-tauri-32.8.0-preview.1
git clone --depth 1 --branch v32.8.0 https://github.com/jgraph/drawio.git drawio
```

## Build and run

Run from the project root. Check the editor revision before building.

```sh
test "$(cat drawio/VERSION)" = "$(node -p "require('./package.json').version")" || exit 1
npm ci
npm run build
app="src-tauri/target/aarch64-apple-darwin/release/bundle/macos/draw.io Tauri.app"
node src/test/assets.mjs dist "$app"
open "$app"
```

The local build uses an ad hoc signature and has no Apple notarization.
Use `npm start` to run a development build.

## Disk image (current branch)

`npm run build` creates both the app bundle and a compressed disk image.
To package an existing release build again, run `npm run postbuild`.

```sh
cd release
shasum -a 256 -c drawio-tauri-32.8.8-mcp-preview.4-macos-arm64.dmg.sha256
open drawio-tauri-32.8.8-mcp-preview.4-macos-arm64.dmg
cd ..
```

Drag the application to Applications and eject the volume.
The disk image contains local Fusion resources. Keep it out of public source releases.

## Verification

```sh
npm test
npm run smoke
node src/test/cli.mjs "$app/Contents/MacOS/drawio-tauri"
```

The window and export tests require a macOS desktop session. The smoke test
opens temporary diagrams, uses a private pasteboard and terminates a test process
to verify draft recovery. It substitutes file pickers and close confirmations.
