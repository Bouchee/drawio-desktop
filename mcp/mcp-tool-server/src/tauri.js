import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { toDrawioFile } from "./pages.js";
import { convertSource } from "../../shared/convert/index.js";

export async function prepareDiagram(type, content, notes)
{
  if (type === "csv")
  {
    const result = await convertSource("csv", content);

    if (!result.xml)
    {
      throw new Error(result.error || result.reason || "Unsupported CSV. Use draw.io XML.");
    }

    content = result.xml;
    notes.push(...(result.warnings || []));
  }

  return type === "mermaid" ? content : toDrawioFile(content);
}

export async function saveDiagram(folder, type, content, notes)
{
  content = await prepareDiagram(type, content, notes);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const mermaid = type === "mermaid";
  const path = join(folder, randomUUID() + (mermaid ? ".mmd" : ".drawio"));

  writeFileSync(path, content, { flag: "wx", mode: 0o600 });
  if (mermaid)
  {
    notes.push("Save the imported diagram as a .drawio file before editing its pages via MCP.");
  }

  return path;
}

export async function openTauri(type, content, notes)
{
  const path = await saveDiagram(join(homedir(), "Drawio MCP"), type, content, notes);

  execFileSync("/usr/bin/open", ["-b", "io.github.bouchee.drawio", path]);
  return path;
}
