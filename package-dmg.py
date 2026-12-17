# /// script
# requires-python = ">=3.11"
# dependencies = ["dmgbuild==2.0.0"]
# ///
"""Package the Apple Silicon app with a fixed Finder layout."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import dmgbuild

config = json.loads(Path("src-tauri/tauri.conf.json").read_text())
name = config["productName"]
app = Path("src-tauri/target/aarch64-apple-darwin/release/bundle/macos") / f"{name}.app"
release = Path("release")
release.mkdir(exist_ok=True)
filename = f"drawio-tauri-{config['version']}-macos-arm64.dmg"
subprocess.run([sys.executable, "mcp/native/bundle.py", app], check=True)
subprocess.run(["codesign", "--verify", "--strict", "--deep", app], check=True)

subprocess.run([sys.executable, "mcp/native/smoke.py", app, "--symlink"], check=True)

# Only the host may be required for page I/O, even when the drawing worker is absent.
with TemporaryDirectory() as tmp:
    standalone = Path(tmp) / "Standalone.app"
    binaries = standalone / "Contents/MacOS"
    binaries.mkdir(parents=True)
    shutil.copy(app / "Contents/MacOS/drawio-mcp", binaries)
    subprocess.run([sys.executable, "mcp/native/page_test.py", standalone], check=True)

# Write the Finder metadata directly so the layout does not depend on Apple Events.
with TemporaryDirectory(dir=release) as tmp:
    image = Path(tmp).resolve() / filename
    dmgbuild.build_dmg(str(image), name, settings={
        "format": "UDZO",
        "files": [str(app.resolve())],
        "symlinks": {"Applications": "/Applications"},
        "icon": "src-tauri/icons/icon.icns",
        "background": "src-tauri/icons/dmg-background.png",
        "window_rect": ((160, 140), (660, 400)),
        "icon_locations": {app.name: (180, 171), "Applications": (480, 171)},
        "icon_size": 112,
        "text_size": 14,
    })
    subprocess.run(["hdiutil", "verify", "-quiet", image], check=True)
    with image.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    image.replace(release / filename)
    (release / (filename + ".sha256")).write_text(f"{digest}  {filename}\n")
    print(f"Created {release / filename} and its SHA-256 checksum")
