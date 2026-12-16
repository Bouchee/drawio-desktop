"""Exercise the installed stdio protocol with no system Node or npm on PATH."""
import json
import fcntl
import os
import signal
import time
import xml.etree.ElementTree as ET
from pathlib import Path
import subprocess
import sys
import tempfile

app = Path(sys.argv[1]).resolve()
host = app / "Contents/MacOS/drawio-mcp"
xml = """<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" vertex="1" parent="1" value="输入"><mxGeometry x="10" y="20" width="100" height="45" as="geometry"/></mxCell>
<mxCell id="b" vertex="1" parent="1" value="输出"><mxGeometry x="10" y="20" width="100" height="45" as="geometry"/></mxCell>
<mxCell id="e" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>"""
with tempfile.TemporaryDirectory() as tmp, subprocess.Popen(
    [host], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=tmp,
    env={"HOME": tmp, "PATH": "/usr/bin:/bin", "TMPDIR": tmp},
) as proc:
    def send(method, params, ident=1):
        msg = dict(jsonrpc="2.0", method=method, params=params)
        if ident:
            msg["id"] = ident
        print(json.dumps(msg), file=proc.stdin, flush=True)
        if ident:
            response = json.loads(proc.stdout.readline())
            assert "result" in response, response
            return response["result"]

    def call(name, error=False, **args):
        result = send("tools/call", dict(name=name, arguments=args))
        assert bool(result.get("isError")) == error, result
        return result["content"][0]["text"]

    try:
        info = send("initialize", dict(protocolVersion="2025-06-18", capabilities={},
                                      clientInfo=dict(name="smoke", version="1")))
        print(info["serverInfo"])
        send("notifications/initialized", {}, None)
        tools = {t["name"] for t in send("tools/list", {})["tools"]}
        assert tools == {"open_drawio_xml", "open_drawio_mermaid", "open_drawio_csv",
                         "create_drawio_file", "get_page", "list_pages", "set_page",
                         "search_shapes", "get_drawio_reference"}, tools
        def child():
            return int(subprocess.check_output(["/usr/bin/pgrep", "-P", str(proc.pid), "-x", "drawio-js"]))
        if "--restart" in sys.argv:
            first = child()
        assert "mxGraphModel" in call("get_drawio_reference", format="xml")
        assert "rectangle" in call("search_shapes", query="rectangle").lower()
        path = str(Path(tmp) / "示例.drawio")
        result = call("create_drawio_file", path=path, content=xml, postLayout="elk")
        assert "NOTE:" not in result and "failed" not in result.lower(), result
        call("create_drawio_file", path=path, content=xml, error=True)
        assert len(json.loads(call("list_pages", path=path))) == 1
        layout = call("get_page", path=path, page=0)
        assert "输入" in layout and layout.count('x="10"') < 2, layout
        original = Path(path)
        original.chmod(0o600)
        previous = original.read_bytes()
        backup = original.with_name("." + original.name + ".bkp")
        for bad in ["<mxGraphModel><root>", "<mxGraphModelWrong/>", "<mxGraphModel><a></b></mxGraphModel>"]:
            call("set_page", path=path, page=0, content=bad, error=True)
            assert original.read_bytes() == previous and not backup.exists()
        with original.open() as locked:
            fcntl.flock(locked, fcntl.LOCK_EX)
            call("set_page", path=path, page=0, content=xml, error=True)
        assert original.read_bytes() == previous and not backup.exists()
        original.write_bytes(previous + b"\n")
        call("set_page", path=path, page=0, content=xml, error=True)
        assert original.read_bytes() == previous + b"\n" and not backup.exists()
        call("get_page", path=path, page=0)
        call("set_page", path=path, page=0, content=xml.replace("输入", "更新"))
        assert backup.read_bytes() == previous + b"\n"
        assert all(f.stat().st_mode & 0o777 == 0o600 for f in (original, backup))
        assert "更新" in call("get_page", path=path, page=0)
        call("list_pages", path=path + ".txt", error=True)
        result = call("create_drawio_file", path=path + ".drawio", content=layout, routing="libavoid")
        assert "NOTE:" not in result and "failed" not in result.lower(), result
        if "--restart" in sys.argv:
            assert child() == first
            before = original.read_bytes()
            os.kill(first, signal.SIGTERM)
            for _ in range(100):
                if subprocess.run(["/usr/bin/pgrep", "-P", str(proc.pid), "-x", "drawio-js"],
                                  stdout=subprocess.DEVNULL).returncode == 1:
                    break
                time.sleep(0.02)
            assert "更新" in call("get_page", path=path, page=0)
            assert child() != first and original.read_bytes() == before
            print("Worker reused and restarted without touching the document")
        for kind, content in [("xml", xml), ("mermaid", "flowchart LR\nA-->B"), ("csv", "name\nA\nB")]:
            call("open_drawio_" + kind, content="", error=True)
            if "--open" in sys.argv:
                text = call("open_drawio_" + kind, content=content)
                saved = Path(text.splitlines()[0].removeprefix("Sent to draw.io Tauri: "))
                assert saved.is_file() and saved.is_relative_to(tmp), text
                svg = Path(tmp) / (kind + ".svg")
                subprocess.run([host.parent / "drawio-tauri", "-x", "--timeout", "20",
                                "-o", svg, saved], check=True, timeout=45, cwd=tmp)
                root = ET.parse(svg).getroot()
                labels = "".join(root.itertext())
                assert root.tag.endswith("svg") and any(e.tag.endswith(("path","rect")) for e in root.iter())
                for label in (["输入", "输出"] if kind == "xml" else ["A", "B"]):
                    assert label in labels, (kind, labels[:300])
                print("Rendered", kind, svg.stat().st_size)
        print("Passed:", sorted(tools))
    finally:
        proc.stdin.close()
        proc.wait(timeout=10)
