"""Build the macOS stdio host and install the private drawing worker in a Tauri bundle."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

app = Path(sys.argv[1]).resolve()
bin_dir = app / "Contents/MacOS"
if not (bin_dir / "drawio-tauri").is_file():
    raise SystemExit("Expected a built draw.io Tauri app")
native = Path("mcp/native")
server = Path("mcp/mcp-tool-server")
target = native / "target"


def fetch(name, url, sha):
    path = target / name
    if not path.exists():
        subprocess.run(["curl", "-fsSL", "--retry", "2", "-o", path.with_suffix(".part"), url], check=True)
        path.with_suffix(".part").replace(path)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != sha:
            path.unlink()
            raise SystemExit(f"Checksum mismatch for {name}")
    return path


subprocess.run(["cargo", "build", "--manifest-path", native / "Cargo.toml", "--target-dir",
                target, "--locked", "--release", "--target", "aarch64-apple-darwin"], check=True)
node = "node-v24.24.0-darwin-arm64"
archive = fetch(node + ".tar.gz", f"https://nodejs.org/dist/v24.24.0/{node}.tar.gz",
                "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14")
index = fetch("search-index.json",
              "https://raw.githubusercontent.com/jgraph/drawio-mcp/8b465de2f3a619014401651c8821c9935633c661/shape-search/search-index.json",
              "4514828507e2a9233b1c36f49b96c042ef0f8243cbe33daed79bd1864754df41")
out = app / "Contents/Resources/mcp"
if out.exists():
    shutil.rmtree(out)
out.mkdir(parents=True)
with tarfile.open(archive) as tar:
    for src, dest in [("bin/node", bin_dir / "drawio-js"), ("LICENSE", out / "NODE-LICENSE")]:
        dest.unlink(missing_ok=True)
        with tar.extractfile(f"{node}/{src}") as data, dest.open("xb") as f:
            shutil.copyfileobj(data, f)
(bin_dir / "drawio-js").chmod(0o755)
shutil.copy(target / "aarch64-apple-darwin/release/drawio-mcp", bin_dir)
shutil.copy(native / "worker.mjs", out)
shutil.copy(index, out)
shutil.copy("mcp/LICENSE", out)
shutil.copytree("mcp/shared", out / "shared", ignore=shutil.ignore_patterns("*.md", "*.xsd", "icon-search.js", "selection.js"))
shutil.copytree(server / "src", out / server.name / "src")
vendor = Path("vendor/libavoid")
(out / server.name / vendor).mkdir(parents=True)
for name in ["libavoid-node.mjs", "libavoid.wasm", "LICENSE"]:
    shutil.copy(server / vendor / name, out / server.name / vendor)
shutil.copy("mcp/package.json", out)
js = Path("drawio/src/main/webapp/js")
shutil.copy(js / "elk/drawio-elk.min.js", out)
shutil.copy(js / "libavoid-js/libavoid-routing.js", out)
for item in [bin_dir / "drawio-js", bin_dir / "drawio-mcp", app]:
    subprocess.run(["codesign", "--force", "--sign", "-", item], check=True)
