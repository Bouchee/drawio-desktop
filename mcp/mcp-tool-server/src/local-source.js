import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

export function localSource(key)
{
  const path = process.env[key];
  if (!path || !isAbsolute(path)) throw new Error(key + " must be an absolute local file path");
  return readFileSync(path, "utf8");
}
