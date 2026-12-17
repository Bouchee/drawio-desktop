import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareDiagram, prepareXml } from "../src/index.js";

test("CSV and Mermaid transformations", async function()
{
  assert.match(await prepareDiagram("csv", {content:"name\nAlpha\nBeta"}, []), /<mxGraphModel[^]*Alpha[^]*Beta/);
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

test("expanded pages get repairs and icon resolution", async function()
{
  const icon = xml.replace("rounded=1;whiteSpace=wrap;html=1;", "icon=aws lambda;");
  const file = '<mxfile><diagram id="p1" name="Expanded">' + icon + "</diagram></mxfile>";
  const result = await prepareXml(file, {}, []);
  assert.match(result, /resIcon=mxgraph\.aws4\.lambda;/);
  assert.match(result, /<mxCell id="e"[^>]*>\s*<mxGeometry relative="1" as="geometry"/);
});
