import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveDiagram } from "../src/tauri.js";

test("Tauri saves editable diagrams and preserves Mermaid source", async function(t)
{
  const dir = mkdtempSync(join(tmpdir(), "tauri-test-"));
  t.after(function() { rmSync(dir, { recursive: true }); });
  const csv = await saveDiagram(dir, "csv", "name\nAlpha\nBeta", []);
  assert.match(readFileSync(csv, "utf8"), /<mxfile[^]*Alpha[^]*Beta/);
  const xml = await saveDiagram(dir, "xml", readFileSync(csv, "utf8"), []);
  assert.notEqual(xml, csv);
  assert.equal(readFileSync(xml, "utf8"), readFileSync(csv, "utf8"));
  const source = "flowchart LR\nA-->B";
  const mmd = await saveDiagram(dir, "mermaid", source, []);
  assert.equal(readFileSync(mmd, "utf8"), source);
  await assert.rejects(saveDiagram(dir, "xml", "invalid", []));
});
