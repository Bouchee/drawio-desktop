"""Exercise the installed stdio protocol with no system Node or npm on PATH."""
import json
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
        assert len(tools) == 9, tools
        assert "mxGraphModel" in call("get_drawio_reference", format="xml")
        assert "rectangle" in call("search_shapes", query="rectangle").lower()
        path = str(Path(tmp) / "示例.drawio")
        result = call("create_drawio_file", path=path, content=xml, postLayout="elk")
        assert "NOTE:" not in result and "failed" not in result.lower(), result
        call("create_drawio_file", path=path, content=xml, error=True)
        assert len(json.loads(call("list_pages", path=path))) == 1
        layout = call("get_page", path=path, page=0)
        assert "输入" in layout and layout.count('x="10"') < 2, layout
        call("set_page", path=path, page=0, content=xml.replace("输入", "更新"))
        assert "更新" in call("get_page", path=path, page=0)
        call("list_pages", path=path + ".txt", error=True)
        result = call("create_drawio_file", path=path + ".drawio", content=layout, routing="libavoid")
        assert "NOTE:" not in result and "failed" not in result.lower(), result
        for kind, content in [("xml", xml), ("mermaid", "flowchart LR\nA-->B"), ("csv", "name\nA\nB")]:
            call("open_drawio_" + kind, content="", error=True)
            if "--open" in sys.argv:
                text = call("open_drawio_" + kind, content=content)
                saved = Path(text.splitlines()[0].removeprefix("Sent to draw.io Tauri: "))
                assert saved.is_file() and saved.is_relative_to(tmp), text
        print("Passed:", sorted(tools))
    finally:
        proc.stdin.close()
        proc.wait(timeout=10)
