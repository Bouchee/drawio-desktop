"""Exercise the installed stdio protocol with no system Node or npm on PATH."""
import json
import html
import fcntl
import base64
import zlib
import urllib.parse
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
def launcher(tmp):
    if "--symlink" not in sys.argv:
        return host
    link = Path(tmp) / "indirect-mcp"
    link.symlink_to(host)
    return link

with tempfile.TemporaryDirectory() as tmp, subprocess.Popen(
    [launcher(tmp)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=tmp,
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
                         "search_shapes", "get_drawio_reference", "get_active_document",
                         "get_current_page", "get_selection","insert_cells","update_cells","connect_cells","undo"}, tools
        if "--no-editor" in sys.argv:
            for name in ["get_active_document", "get_current_page", "get_selection"]:
                assert "Open a diagram" in call(name, error=True)
        if "--live" in sys.argv or "--saved" in sys.argv:
            diagram = Path(tmp) / "live.drawio"
            diagram.write_text('<mxfile><diagram name="测试页" id="test">' + xml + '</diagram></mxfile>')
            disk = diagram.read_bytes()
            editor = subprocess.Popen([host.parent/"drawio-tauri", diagram],
                env=dict(os.environ, HOME=tmp, CFFIXED_USER_HOME=tmp, DRAWIO_TEST_DIR=tmp, DRAWIO_DIAGNOSTICS="1", DRAWIO_SMOKE_TEST="1" if "--live" in sys.argv else "0"))
            try:
                live = "--live" in sys.argv
                for _ in range(100):
                    response = send("tools/call", dict(name="get_active_document", arguments={}))
                    if not response.get("isError"):
                        doc = json.loads(response["content"][0]["text"])
                        if doc["unsavedChanges"] == live:
                            break
                    time.sleep(0.15)
                else:
                    raise AssertionError(response)
                page = json.loads(call("get_current_page"))
                selected = json.loads(call("get_selection"))
                print(doc, selected["selection"])
                for result in [doc,page,selected]:
                    assert result["path"] == str(diagram) and result["page"]["name"] == "测试页", result
                if live:
                    assert page["nonFinite"] is None
                    # Pipeline independent reads. Responses may arrive in any order.
                    names = ["get_active_document", "get_current_page", "get_selection"]
                    for ident, name in enumerate(names, 21):
                        print(json.dumps(dict(jsonrpc="2.0", id=ident, method="tools/call",
                                              params=dict(name=name, arguments={}))), file=proc.stdin)
                    proc.stdin.flush()
                    replies = [json.loads(proc.stdout.readline()) for _ in names]
                    assert {r["id"] for r in replies} == {21, 22, 23}
                    for r in replies:
                        data = json.loads(r["result"]["content"][0]["text"])
                        assert data["revision"] == page["revision"]
                    print("PASS concurrent reads and JSON-safe bridge")
                    assert "未保存的节点" in page["xml"]
                    cells = {c["id"]: c for c in selected["selection"]}
                    assert cells["a"]["label"] == "未保存的节点"
                    assert cells["e"]["source"] == "a" and cells["e"]["target"] == "b"
                    rev = page["revision"]
                    for action, fields in [
                        ("insert_cells",dict(cells=[dict(x=10,y=150,label="drag")])),
                        ("update_cells",dict(cells=[dict(id="a",label="drag")])),
                        ("connect_cells",dict(source="a",target="b")),
                        ("undo",{})]:
                        assert "busy" in call(action, revision=rev, error=True, **fields)
                    assert json.loads(call("get_current_page"))["revision"] == rev
                    print("PASS all live writes blocked during drag")
                    call("undo", revision=rev, error=True)
                    call("update_cells", revision=rev, cells=[dict(id="a", label="bad"), dict(id="missing", x=1)], error=True)
                    assert json.loads(call("get_current_page"))["xml"] == page["xml"]
                    created = json.loads(call("insert_cells", revision=rev,
                        cells=[dict(x=10,y=150,label="新节点",fill="#557799"),dict(x=250,y=150,label="二")]))
                    assert created["revision"] != rev and len(created["ids"]) == 2
                    call("undo", revision=rev, error=True)
                    call("update_cells",revision=rev,cells=[dict(id="a",x=123)],error=True)
                    undo = json.loads(call("undo",revision=created["revision"]))
                    assert "新节点" not in json.loads(call("get_current_page"))["xml"]
                    call("undo",revision=undo["revision"],error=True)
                    assert "Invalid or protected geometry" in call("update_cells", revision=undo["revision"],
                        cells=[dict(id="no-geo",width=50)], error=True)
                    no_geo = json.loads(call("update_cells",revision=undo["revision"],
                        cells=[dict(id="no-geo",label="无几何",fill="#009988")]))
                    assert "无几何" in json.loads(call("get_current_page"))["xml"]
                    special = 'A & B "中文" <标签> \'单引号\'\n第二行'
                    node = json.loads(call("insert_cells", revision=no_geo["revision"],
                        cells=[dict(x=50,y=100,label="wrap")]))
                    wrapped = node["ids"][0]
                    changed = json.loads(call("update_cells", revision=node["revision"],
                        cells=[dict(id=wrapped,label=special), dict(id="html",label=special)]))
                    root = ET.fromstring(json.loads(call("get_current_page"))["xml"])
                    values = {c.get("id"): c.get("value") for c in root.iter("mxCell")}
                    assert values[wrapped] == special, repr(values[wrapped])
                    assert html.unescape(values["html"].replace("<br>", "\n")) == special and "<br>" in values["html"], values
                    assert "<标签>" not in values["html"]
                    print("PASS wrapped plain text and multiline HTML")
                    changed = json.loads(call("update_cells",revision=changed["revision"],
                        cells=[dict(id="a",x=300,width=180,label='测试 "中文"',stroke="#112233")]))
                    root = ET.fromstring(json.loads(call("get_current_page"))["xml"])
                    cell = root.find(".//mxCell[@id='a']")
                    assert cell.get("value") == '测试 "中文"' and cell.find("mxGeometry").get("x") == "300", ET.tostring(cell)
                    connected = json.loads(call("connect_cells",revision=changed["revision"],source="b",target="a",label="回路"))
                    assert len(connected["ids"]) == 1 and "回路" in json.loads(call("get_current_page"))["xml"]
                    call("undo",revision=connected["revision"])
                    after = json.loads(call("get_current_page"))["xml"]
                    assert "回路" not in after and "测试" in after
                    print("PASS live insert, update, connect, guarded undo and rejected stale or partial edits")
                else:
                    assert "输入" in page["xml"] and selected["selection"] == []
                assert diagram.read_bytes() == disk
                print("Live canvas matches editor, file unchanged")
            finally:
                editor.terminate()
                editor.wait(timeout=10)
        def child():
            return int(subprocess.check_output(["/usr/bin/pgrep", "-P", str(proc.pid), "-x", "drawio-js"]))
        assert "mxGraphModel" in call("get_drawio_reference", format="xml")
        assert "flowchart" in call("get_drawio_reference", format="mermaid").lower()
        call("get_drawio_reference", format="unknown", error=True)
        if "--restart" in sys.argv:
            assert subprocess.run(["/usr/bin/pgrep", "-P", str(proc.pid), "-x", "drawio-js"],
                                  stdout=subprocess.DEVNULL).returncode == 1
        assert "rectangle" in call("search_shapes", query="rectangle").lower()
        if "--restart" in sys.argv:
            first = child()
        for name in ["search_shapes", "open_drawio_csv", "open_drawio_mermaid"]:
            result = send("tools/call", {"name": name})
            assert result.get("isError"), result
            assert "Cannot read" not in result["content"][0]["text"], result
        for limit in [-1, 0, 1.5, 51, "1", None]:
            assert "limit" in call("search_shapes", query="aws", limit=limit, error=True)
        assert len(json.loads(call("search_shapes", query="aws", limit=1))) == 1
        icon = xml.replace('id="a" vertex=', 'id="a" style="icon=aws lambda;" vertex=')
        encoded = base64.b64encode(zlib.compress(urllib.parse.quote(icon, safe="").encode(), wbits=-15)).decode()
        imported = Path(tmp) / "compressed-input.drawio"
        call("create_drawio_file", path=str(imported), content=f'<mxfile><diagram id="c">{encoded}</diagram></mxfile>')
        assert "resIcon=mxgraph.aws4.lambda" in call("get_page",path=str(imported),page="c")
        fenced = Path(tmp) / "fenced.drawio"
        call("create_drawio_file", path=str(fenced), content=f'```xml\n<mxfile><diagram id="c">{encoded}</diagram></mxfile>\n```', postLayout="elk")
        repaired = call("get_page", path=str(fenced), page="c")
        assert "resIcon=mxgraph.aws4.lambda" in repaired and repaired.count('x="10"') < 2
        broken = Path(tmp) / "bad-wrapper.drawio"
        call("create_drawio_file",path=str(broken),content=f'<mxfile><diagram name="A & B">{encoded}</diagram></mxfile>',error=True)
        assert not broken.exists()
        unread = Path(tmp) / "unread.drawio"
        initial = "<mxfile><diagram>" + xml + "</diagram></mxfile>"
        unread.write_text(initial)
        assert "get_page" in call("set_page", path=str(unread), page="0", content=xml, error=True)
        assert unread.read_text() == initial and not (Path(tmp)/".unread.drawio.bkp").exists()
        path = str(Path(tmp) / "示例.drawio")
        result = call("create_drawio_file", path=path, content=xml, postLayout="elk")
        assert "NOTE:" not in result and "failed" not in result.lower(), result
        call("create_drawio_file", path=path, content=xml, error=True)
        assert len(json.loads(call("list_pages", path=path))) == 1
        layout = call("get_page", path=path, page="0")
        assert "输入" in layout and layout.count('x="10"') < 2, layout
        original = Path(path)
        assert original.stat().st_mode & 0o777 == 0o600
        previous = original.read_bytes()
        backup = original.with_name("." + original.name + ".bkp")
        for bad in ["<mxGraphModel><root>", "<mxGraphModelWrong/>", "<mxGraphModel><a></b></mxGraphModel>"]:
            call("set_page", path=path, page="0", content=bad, error=True)
            assert original.read_bytes() == previous and not backup.exists()
        with original.open() as locked:
            fcntl.flock(locked, fcntl.LOCK_EX)
            call("set_page", path=path, page="0", content=xml, error=True)
        assert original.read_bytes() == previous and not backup.exists()
        original.write_bytes(previous + b"\n")
        call("set_page", path=path, page="0", content=xml, error=True)
        assert original.read_bytes() == previous + b"\n" and not backup.exists()
        call("get_page", path=path, page="0")
        call("set_page", path=path, page="0", content=xml.replace("输入", "更新"))
        assert backup.read_bytes() == previous + b"\n"
        assert all(f.stat().st_mode & 0o777 == 0o600 for f in (original, backup))
        assert "更新" in call("get_page", path=path, page="0")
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
            assert "更新" in call("get_page", path=path, page="0")
            assert subprocess.run(["/usr/bin/pgrep", "-P", str(proc.pid), "-x", "drawio-js"],
                                  stdout=subprocess.DEVNULL).returncode == 1
            assert "rectangle" in call("search_shapes", query="rectangle").lower()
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
