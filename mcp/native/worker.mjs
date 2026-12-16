// A single isolated job. Only the Rust host speaks MCP or launches applications.
import { tools, executeTool } from "./mcp-tool-server/src/index.js";
import { readFileSync } from "node:fs";

const request = JSON.parse(readFileSync(0, "utf8"));
const result = request === null ? tools : await executeTool(request, true);
process.stdout.write(JSON.stringify(result));
