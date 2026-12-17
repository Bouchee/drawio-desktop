"""Black-box page safety tests. Only use temporary drawings and stdio clients."""
import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
import xml.etree.ElementTree as ET
import zlib

HOST = Path(sys.argv.pop(1)).resolve() / "Contents/MacOS/drawio-mcp"


def model(value):
    return ('<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
            f'<mxCell id="2" vertex="1" parent="1" value="{value}"/>'
            '</root></mxGraphModel>')


def compressed(xml):
    encoded = urllib.parse.quote(xml, safe="").encode()
    return base64.b64encode(zlib.compress(encoded, wbits=-15)).decode()


class Pages(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "多页.drawio"
        self.backup = self.path.with_name("." + self.path.name + ".bkp")
        self.backup.write_bytes(b"existing backup")
        self.path.write_text('<mxfile><diagram id="a" name="Alpha">' + model("first")
                             + '</diagram><diagram id="b" name="Beta">' + compressed(model("second"))
                             + '</diagram></mxfile>')
        self.a = self.client()
        self.b = self.client()

    def client(self):
        proc = subprocess.Popen([HOST], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE)

        def close():
            proc.stdin.close()
            proc.wait(timeout=10)
            proc.stdout.close()
        self.addCleanup(close)

        def send(method, params, expect=True):
            msg = dict(jsonrpc="2.0", method=method, params=params)
            if expect:
                msg["id"] = 1
            print(json.dumps(msg), file=proc.stdin, flush=True)
            if expect:
                result = json.loads(proc.stdout.readline())
                self.assertIn("result", result)
                return result["result"]
        send("initialize", dict(protocolVersion="2025-06-18", capabilities={},
                                clientInfo=dict(name="page-test", version="1")))
        send("notifications/initialized", {}, False)

        def call(name, error=False, **args):
            result = send("tools/call", dict(name=name, arguments=dict(path=str(self.path), **args)))
            self.assertEqual(bool(result.get("isError")), error, result)
            return result["content"][0]["text"]
        return call

    def rejected(self, page, xml, reason):
        before = self.path.read_bytes(), self.backup.read_bytes()
        result = self.a("set_page", page=page, content=xml, error=True)
        self.assertIn(reason, result)
        self.assertEqual(before, (self.path.read_bytes(), self.backup.read_bytes()))

    def test_numeric_selectors_and_string_contract(self):
        huge = "999999999999999999999999"
        self.path.write_text(self.path.read_text().replace('name="Alpha"', 'name="2025"')
            .replace('name="Beta"', 'name="2026"').replace('id="b"', f'id="{huge}"'))
        self.assertEqual(self.a("get_page",page="2026"),model("second"))
        self.a("set_page",page=huge,content=model("updated"))
        self.assertEqual(self.a("get_page",page=huge),model("updated"))
        self.a("set_page",page="2026",content=model("again"))
        self.a("get_page",page="0")
        for invalid in [0, 1, "", None, False]:
            self.a("get_page",page=invalid,error=True)
            self.rejected(invalid,model("invalid"),"string")

    def test_page_declaration_never_embedded(self):
        declaration = '<?xml version="1.0" encoding="UTF-8"?>'
        for page in ["0","1"]:
            self.a("get_page", page=page)
            self.a("set_page", page=page, content=declaration + model("中文"))
            self.assertEqual(self.a("get_page",page=page),model("中文"))
        body = ET.parse(self.path).getroot()[1].text
        self.assertEqual(urllib.parse.unquote(zlib.decompress(base64.b64decode(body),-15).decode()),model("中文"))

    def test_list_never_grants_write(self):
        self.a("list_pages")
        self.rejected("0", model("blind"), "get_page")
        self.a("get_page", page="Alpha")
        self.rejected("Beta", model("blind"), "get_page")

    def test_listing_after_external_edit(self):
        self.a("get_page", page="0")
        self.b("get_page", page="a")
        self.b("set_page", page="Alpha", content=model("new"))
        self.a("list_pages")
        self.rejected("a", model("stale"), "get_page")

    def test_other_page_read_and_write_do_not_refresh_stale_page(self):
        self.a("get_page", page="b")
        self.b("get_page", page="1")
        self.b("set_page", page="Beta", content=model("外部修改"))
        self.a("get_page", page="0")
        self.rejected("Beta", model("stale"), "get_page")
        self.a("set_page", page="Alpha", content=model("different"))
        self.rejected("1", model("still stale"), "get_page")
        self.assertEqual(self.a("get_page", page="1"), model("外部修改"))
        before = self.path.read_bytes()
        self.a("set_page", page="b", content=model("确认修改"))
        self.assertEqual(self.backup.read_bytes(), before)
        self.assertEqual(self.b("get_page", page="0"), model("different"))
        page = ET.parse(self.path).getroot()[1]
        self.assertEqual(urllib.parse.unquote(zlib.decompress(base64.b64decode(page.text), -15).decode()),
                         model("确认修改"))

    def test_disjoint_edits_preserve_each_other(self):
        self.a("get_page", page="Alpha")
        self.b("get_page", page="Beta")
        self.b("set_page", page="1", content=model("client-B"))
        self.a("set_page", page="0", content=model("client-A"))
        self.assertEqual(self.b("get_page", page="0"), model("client-A"))
        self.assertEqual(self.a("get_page", page="1"), model("client-B"))

    def test_page_reordering_invalidates_old_index(self):
        self.a("get_page", page="0")
        doc = ET.parse(self.path)
        root = doc.getroot()
        root[:] = list(reversed(root))
        doc.write(self.path, encoding="utf-8")
        self.rejected("0", model("wrong-page"), "get_page")

    def test_malformed_compressed_sibling_prevents_commit(self):
        self.path.write_text(self.path.read_text().replace(compressed(model("second")),
            compressed(model("second").replace("<root>", "<root>]]>"))))
        self.a("get_page", page="0")
        self.rejected("0", model("change"), "XML")

    def test_write_does_not_grant_another_read(self):
        self.a("get_page", page="0")
        self.a("set_page", page="0", content=model("same"))
        self.rejected("0", model("again"), "get_page")

    def test_invalid_xml_keeps_both_files(self):
        for page in ["0", "1"]:
            self.a("get_page", page=page)
            for bad in [model("x").replace('value="x"', 'value="x" 1bad="x"'),
                        model("x").replace("<root>", "<root>]]>")]:
                with self.subTest(page=page, xml=bad):
                    self.rejected(page, bad, "XML")


if __name__ == "__main__":
    unittest.main()
