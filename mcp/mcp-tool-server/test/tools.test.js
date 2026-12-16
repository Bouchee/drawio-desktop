import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { expandPages, toDrawioFile } from "../src/pages.js";
import { tools, references, prepareDiagram, prepareXml } from "../src/index.js";

// Clients index tool descriptions: VS Code Copilot embeds them in batches for
// its tool search, and one description over the embedding limit fails the
// whole batch, other servers' tools included (jgraph/drawio-mcp#76). The
// references used to be appended to two descriptions (~35k / 14k characters);
// they are served by get_drawio_reference now, and this keeps them out.
const MAX_DESCRIPTION_LENGTH = 2048;

function readShared(name)
{
  return readFileSync(new URL("../../shared/" + name, import.meta.url), "utf-8");
}

test("every tool description stays short", function()
{

  assert.ok(tools.length > 0);

  for (const tool of tools)
  {
    assert.ok(tool.description.length <= MAX_DESCRIPTION_LENGTH,
      tool.name + " description is " + tool.description.length +
      " characters (max " + MAX_DESCRIPTION_LENGTH + ")");
  }
});

test("the diagram tools point at get_drawio_reference", function()
{
  const byName = Object.fromEntries(tools.map(function(tool) { return [tool.name, tool]; }));

  assert.deepEqual(byName.get_drawio_reference.inputSchema.properties.format.enum,
    ["xml", "mermaid"]);
  assert.match(byName.open_drawio_xml.description, /get_drawio_reference with format "xml"/);
  assert.match(byName.open_drawio_mermaid.description, /get_drawio_reference with format "mermaid"/);
});

test("open_drawio_xml inlines the XML essentials", function()
{
  const xmlTool = tools.find(function(tool) { return tool.name === "open_drawio_xml"; });

  const essentials = readShared("xml-essentials.md").trim();

  // Without the label gap, which fitEdgeLabels adds to every edge
  assert.ok(essentials.includes("defaultLabelBackgroundColor=page;"));
  assert.ok(xmlTool.description.includes(essentials.replace("defaultLabelBackgroundColor=page;", "")));
  assert.ok(!xmlTool.description.includes("defaultLabelBackgroundColor"));
});


test("reference sources, CSV and Mermaid transformations", async function()
{
  assert.equal(references.xml, readShared("xml-reference.md"));
  assert.equal(references.mermaid, readShared("mermaid-reference.md"));
  assert.match(await prepareDiagram("csv", {content:"name\nAlpha\nBeta"}, []), /<mxfile[^]*Alpha[^]*Beta/);
  const content = "flowchart LR\nA-->B";
  assert.equal(await prepareDiagram("mermaid", {content}, []), content);
  assert.match(await prepareDiagram("mermaid", {content, postLayout:"elk"}, []), /elk/i);
});

const xml = '<mxGraphModel adaptiveColors="auto"><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
  '<mxCell id="a" value="Start" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1">' +
  '<mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell>' +
  '<mxCell id="b" value="End" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1">' +
  '<mxGeometry x="40" y="200" width="120" height="60" as="geometry"/></mxCell>' +
  '<mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;html=1;" edge="1" parent="1" source="a" target="b"/>' +
  "</root></mxGraphModel>";

test("compressed pages expand before repair and icon resolution", async function()
{
  const icon = xml.replace("rounded=1;whiteSpace=wrap;html=1;", "icon=aws lambda;");
  const compressed = deflateRawSync(encodeURIComponent(icon)).toString("base64");
  const file = '<mxfile><diagram id="p1" name="Compressed">' + compressed + "</diagram></mxfile>";
  const result = toDrawioFile(await prepareXml(expandPages(file), {}, []));
  assert.match(result, /resIcon=mxgraph\.aws4\.lambda;/);
  assert.match(result, /<mxCell id="e"[^>]*>\s*<mxGeometry relative="1" as="geometry"/);
});
