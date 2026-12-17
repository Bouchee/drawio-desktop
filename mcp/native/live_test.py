"""Build an isolated editor fixture and exercise the packaged MCP over real stdio."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

app = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory(dir="src-tauri/target") as tmp:
    folder = Path(tmp).resolve()
    web = folder / "web"
    shutil.copytree("dist", web)
    with (web / "desktop.js").open("a") as js:
        js.write("""
;(() => {
  const ready = window.desktopReady
  window.desktopReady = ui => {
    ready(ui)
    const timer = setInterval(() => {
      const file = ui.getCurrentFile()
      const graph = ui.editor.graph
      if (!file || !graph.model.getCell('a')) return
      clearInterval(timer)
      // A non-finite field must become JSON null before WebKit bridges the reply.
      const live = window.desktopLive
      // Exercise the actual edit guards while holding a simulated mouse drag.
      let dragging = true
      window.desktopLive = (name,...args) => {
        const previous = graph.isMouseDown
        if (dragging) graph.isMouseDown = true
        try { return {...live(name,...args), nonFinite: NaN} }
        finally {
          graph.isMouseDown = previous
          if (name === 'undo') dragging = false
        }
      }
      ui.editor.autosave = false
      file.isAutosave = () => false
      graph.insertVertex(graph.getDefaultParent(),'html','HTML',50,200,150,60,'html=1;whiteSpace=wrap;')
      const noGeo = graph.insertVertex(graph.getDefaultParent(),'no-geo','no geometry',0,0,50,50)
      graph.model.setGeometry(noGeo,null)
      const cell = graph.model.getCell('a')
      graph.model.setValue(cell, '未保存的节点')
      graph.setSelectionCells([cell, graph.model.getCell('e')])
    }, 100)
  }
})()
""")
    env = dict(os.environ, TAURI_CONFIG=json.dumps({"build":{"frontendDist":str(web)}}))
    subprocess.run(["cargo","build","--locked","--manifest-path","src-tauri/Cargo.toml"],env=env,check=True)
    bundle = folder / "Fixture.app"
    bin_dir = bundle / "Contents/MacOS"
    bin_dir.mkdir(parents=True)
    for name in ["drawio-mcp","drawio-js"]:
        shutil.copy(app / "Contents/MacOS" / name, bin_dir)
    (bundle / "Contents/Resources").symlink_to(app / "Contents/Resources")
    shutil.copy("src-tauri/target/debug/drawio-tauri",bin_dir)
    subprocess.run([sys.executable,"mcp/native/smoke.py",bundle,"--no-editor","--live","--symlink"],check=True,timeout=60)
