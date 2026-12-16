import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { parseDiagrams, listPageMeta, findPage, decompressDiagram,
  pageFromText, replacePage, toDrawioFile } from "../src/pages.js";

const PAGE1_XML = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';
const PAGE2_XML = '<mxGraphModel><root><mxCell id="0"/><mxCell id="2" parent="0" value="two"/></root></mxGraphModel>';

function compress(xml)
{
  return deflateRawSync(encodeURIComponent(xml)).toString("base64");
}

const MIXED_FILE =
  '<mxfile host="app.diagrams.net" modified="2026-01-01T00:00:00.000Z">' +
  `<diagram id="id-one" name="First">${PAGE1_XML}</diagram>` +
  `<diagram id="id-two" name="2">${compress(PAGE2_XML)}</diagram>` +
  '<diagram id="id-three" name="Empty"/>' +
  "</mxfile>";

test("listPageMeta returns index, id, name, size for every page", function ()
{
  const meta = listPageMeta(MIXED_FILE);

  assert.equal(meta.length, 3);
  assert.deepEqual(meta.map(function (m) { return m.id; }), ["id-one", "id-two", "id-three"]);
  assert.deepEqual(meta.map(function (m) { return m.name; }), ["First", "2", "Empty"]);
  assert.equal(meta[0].approxSizeBytes, Buffer.byteLength(PAGE1_XML, "utf8"));
  assert.equal(meta[2].approxSizeBytes, 0);
});

test("pageFromText resolves by index, name, and id", function ()
{

  assert.equal(pageFromText(MIXED_FILE, "0").xml, PAGE1_XML);
  assert.equal(pageFromText(MIXED_FILE, "First").xml, PAGE1_XML);
  assert.equal(pageFromText(MIXED_FILE, "id-one").xml, PAGE1_XML);
});

test("pageFromText decompresses a compressed page", function ()
{

  assert.equal(pageFromText(MIXED_FILE, "1").xml, PAGE2_XML);
});

test("a page with a numeric name is reachable via its id", function ()
{

  // "2" is parsed as an index (the Empty page), but id still works.
  assert.equal(pageFromText(MIXED_FILE, "2").xml, "");
  assert.equal(pageFromText(MIXED_FILE, "id-two").xml, PAGE2_XML);
});

test("findPage errors on out-of-range index, unknown name, duplicate names", function ()
{
  const diagrams = parseDiagrams(MIXED_FILE);

  assert.throws(function () { findPage(diagrams, "3"); }, /out of range/);
  assert.throws(function () { findPage(diagrams, "Nope"); }, /No page with name or id/);

  const dupes = parseDiagrams(
    '<mxfile><diagram id="a" name="Same"/><diagram id="b" name="Same"/></mxfile>');
  assert.throws(function () { findPage(dupes, "Same"); }, /Multiple pages named "Same".*indices: 0, 1/);
});

test("replacePage replaces one page and leaves the rest byte-identical", function ()
{
  const newXml = '<mxGraphModel><root><mxCell id="0"/><mxCell id="9" parent="0"/></root></mxGraphModel>';

  const result = replacePage(MIXED_FILE, "First", newXml);
  assert.equal(result.compressed, false);

  const text = result.updated;
  assert.equal(text, MIXED_FILE.replace(PAGE1_XML, newXml));
  assert.equal(pageFromText(result.updated, "id-two").xml, PAGE2_XML);
});

test("replacePage keeps a compressed page compressed", function ()
{
  const newXml = '<mxGraphModel><root><mxCell id="0"/></root></mxGraphModel>';

  const result = replacePage(MIXED_FILE, "id-two", newXml);
  assert.equal(result.compressed, true);

  const page = parseDiagrams(result.updated)[1];
  assert.ok(!page.body.startsWith("<"), "body should still be compressed");
  assert.equal(pageFromText(result.updated, "id-two").xml, newXml);
});

test("replacePage handles self-closing <diagram/> pages without corrupting the file", function ()
{
  const newXml = '<mxGraphModel><root><mxCell id="0"/></root></mxGraphModel>';

  const result = replacePage(MIXED_FILE, "Empty", newXml);

  const meta = listPageMeta(result.updated);
  assert.equal(meta.length, 3);
  assert.equal(pageFromText(result.updated, "Empty").xml, newXml);
  assert.equal(pageFromText(result.updated, "First").xml, PAGE1_XML);
});

test("replacePage rejects content that is not a single mxGraphModel", function ()
{

  assert.throws(function ()
  {
    replacePage(MIXED_FILE, "First", "<mxfile><diagram>x</diagram></mxfile>");
  }, /must be plain <mxGraphModel> XML/);
});

test("replacePage rejects content containing <diagram> tags (structure injection)", function ()
{
  const injection = `${PAGE1_XML}</diagram><diagram name="evil">payload`;

  assert.throws(function ()
  {
    replacePage(MIXED_FILE, "First", injection);
  }, /must not contain <diagram> tags/);


});

test("decompressDiagram enforces the inflated size cap", function ()
{
  const big = `<mxGraphModel>${"x".repeat(4096)}</mxGraphModel>`;

  assert.equal(decompressDiagram(compress(big)), big);
  assert.throws(function () { decompressDiagram(compress(big), 1024); }, /exceeds the 1024 byte limit/);
});

test("decompressDiagram reports invalid data as a clean error", function ()
{
  assert.throws(function () { decompressDiagram("not-base64-deflate!!"); }, /Failed to decompress/);
});

test("toDrawioFile saves a single mxGraphModel as one uncompressed page", function ()
{
  const text = toDrawioFile("\n" + PAGE1_XML + "\n");
  const diagrams = parseDiagrams(text);

  assert.ok(text.startsWith("<mxfile>"));
  assert.equal(diagrams.length, 1);
  assert.equal(diagrams[0].attrs.name, "Page-1");
  assert.match(diagrams[0].attrs.id, /^[A-Za-z0-9_-]{20}$/);
  assert.equal(decompressDiagram(diagrams[0].body), PAGE1_XML);
});

test("toDrawioFile keeps an mxfile with its pages, uncompressed, and drops an XML declaration", function ()
{
  // The compressed second page is saved as plain XML, as the docs promise.
  assert.equal(toDrawioFile('<?xml version="1.0" encoding="UTF-8"?>\n' + MIXED_FILE),
    MIXED_FILE.replace(compress(PAGE2_XML), PAGE2_XML) + "\n");
});

test("toDrawioFile rejects XML that draw.io can't open", function ()
{
  // Mismatched inner tags behind a correct outer element.
  assert.throws(function ()
  {
    toDrawioFile('<mxGraphModel><root><mxCell id="0"><mxCell id="1" parent="0"/></root></mxGraphModel>');
  }, /not well-formed: <\/root> closes <mxCell>/);
  assert.throws(function ()
  {
    toDrawioFile('<mxfile><diagram id="p" name="x"><mxGraphModel><root></mxGraphModel></diagram></mxfile>');
  }, /not well-formed/);
  // Two diagrams in what should be one.
  assert.throws(function () { toDrawioFile(PAGE1_XML + PAGE2_XML); }, /not well-formed/);
  // A page of text, and a compressed page that holds no diagram.
  assert.throws(function ()
  {
    toDrawioFile('<mxfile><diagram id="p" name="x">hello world</diagram></mxfile>');
  }, /page 0 \("x"\)/);
  assert.throws(function ()
  {
    toDrawioFile(`<mxfile><diagram id="p" name="x">${compress("hello world")}</diagram></mxfile>`);
  }, /page 0 \("x"\) holds no <mxGraphModel>/);
});

test("a page name with > in it is listed, read and changed like any other", function ()
{
  // Valid XML: only < and & must be escaped in an attribute value.
  const file = `<mxfile><diagram id="p1" name="A > B">${PAGE1_XML}</diagram>` +
    `<diagram id="p2" name="C">${compress(PAGE2_XML)}</diagram></mxfile>`;

  assert.deepEqual(listPageMeta(file).map(function (m) { return [m.id, m.name, m.approxSizeBytes]; }),
    [["p1", "A > B", Buffer.byteLength(PAGE1_XML, "utf8")], ["p2", "C", compress(PAGE2_XML).length]]);
  assert.equal(pageFromText(file, "A > B").xml, PAGE1_XML);

  const result = replacePage(file, "A > B", PAGE2_XML);

  assert.equal(result.updated, file.replace(PAGE1_XML, PAGE2_XML));
});

test("toDrawioFile rejects content that is no diagram", function ()
{
  assert.throws(function () { toDrawioFile("flowchart TD\n  A --> B"); }, /must be draw\.io XML/);
  assert.throws(function () { toDrawioFile("<mxGraphModel><root>"); }, /must be draw\.io XML/);
  assert.throws(function () { toDrawioFile("<mxfile></mxfile>"); }, /without <diagram> pages/);
  assert.throws(function ()
  {
    toDrawioFile('<mxGraphModel><root></root></mxGraphModel></diagram><diagram name="x"><mxGraphModel></mxGraphModel>');
  }, /must not contain <diagram> tags/);
});


test("malformed page changes fail before compression or replacement", function()
{
  for (const page of [0, 1])
  {
    for (const bad of ["<mxGraphModel><root>", "<mxGraphModelExtra/>", "<mxGraphModel>&#0;</mxGraphModel>", "<mxGraphModel>\u0000</mxGraphModel>", "<mxGraphModel><a></b></mxGraphModel>"])
    {
      assert.throws(() => replacePage(MIXED_FILE, page, bad));
    }
  }
});
