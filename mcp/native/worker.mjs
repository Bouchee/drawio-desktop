// Only the host handles document paths. This process transforms snapshots.
import { createInterface } from "node:readline";
import { tools, references, search, prepareDiagram, prepareXml } from "./mcp-tool-server/src/index.js";
import { expandPages, listPageMeta, pageFromText, replacePage, toDrawioFile } from "./mcp-tool-server/src/pages.js";

function message(text)
{
  return { content: [{ type: "text", text }] };
}

async function run({ name, arguments: args = {}, document })
{
  if ((name === "get_page" || name === "set_page") && args.page == null)
  {
    throw new Error("Missing page");
  }
  switch (name)
  {
    case "create_drawio_file":
    {
      if (typeof args.content !== "string" || !args.content.trim()) throw new Error("Expected XML content");
      const notes = [];
      const xml = await prepareXml(expandPages(args.content), args, notes);
      return { write: toDrawioFile(xml), notes };
    }
    case "get_page":
    {
      const page = pageFromText(document, args.page);
      return { reply: message(page.xml), page: page.index, offset: page.offset };
    }
    case "list_pages":
      return message(JSON.stringify(listPageMeta(document), null, 2));
    case "set_page":
    {
      const page = replacePage(document, args.page, args.content);
      const expanded = expandPages(page.updated);
      return { write: page.updated, page: page.index, offset: page.offset,
        expanded: expanded === page.updated ? undefined : expanded };
    }
    case "search_shapes":
    {
      const matches = await search(args.query, args.limit);
      return message(matches.length ? JSON.stringify(matches, null, 2) : "No shapes found for query: " + args.query);
    }
    case "get_drawio_reference":
      if (!Object.hasOwn(references, args.format)) throw new Error('format must be "xml" or "mermaid"');
      return message(references[args.format]);
    case "open_drawio_xml":
    case "open_drawio_mermaid":
    case "open_drawio_csv":
    {
      const notes = [];
      const diagram = await prepareDiagram(name.slice("open_drawio_".length), args, notes);
      return { diagram, notes };
    }
    default:
      throw new Error("Unsupported drawing operation");
  }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity }))
{
  try
  {
    const request = JSON.parse(line);
    const result = request === null ? tools : await run(request);
    process.stdout.write(JSON.stringify(result) + "\n");
  }
  catch (error)
  {
    process.stdout.write(JSON.stringify({ ...message(error.message), isError: true }) + "\n");
  }
}
