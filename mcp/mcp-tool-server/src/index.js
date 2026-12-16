// Tauri drawing operations and tool schemas, derived from jgraph/drawio-mcp.
// Rust owns the MCP transport, document paths and application launch.
import { readFileSync } from "node:fs";
import { routeXml } from "./libavoid-pass.js";
import { layoutXml } from "./elk-pass.js";
import { SHAPE_INDEX } from "./cdn-cache.js";
import { loadShapeIndex } from "./shape-index.js";
import { toDrawioFile } from "./pages.js";
import { buildTagMap, searchShapes } from "../../shared/shape-search.js";
import { repairDiagramXml, leakedArguments } from "../../shared/repair-xml.js";
import { normalizeDiagram } from "../../shared/normalize-model.js";
import { snapWaypoints } from "../../shared/edge-waypoints.js";
import { fitEdgeLabels, addLabelPerimeters } from "../../shared/label-perimeter.js";
import * as mermaidElk from "../../shared/mermaid-elk.js";

function readShared(name)
{
  return readFileSync(new URL("../../shared/" + name, import.meta.url), "utf8");
}

// The full references are served by get_drawio_reference rather than appended
// to the tool descriptions: at ~35k / 14k characters (the XML one ~16k tokens)
// they made the descriptions too long for clients that index them — VS Code
// Copilot embeds descriptions in batches for its tool search, and one
// oversized description fails the whole batch, other servers' tools included
// (jgraph/drawio-mcp#76). open_drawio_xml inlines the condensed XML reference
// (xml-essentials.md) instead, which in LLM tests did as well as the full one.
export const references =
{
  xml: readShared("xml-reference.md"),
  mermaid: readShared("mermaid-reference.md"),
};

// The label gap in the edge template is for the skill and the project
// instructions, whose files open without this server. Here fitEdgeLabels adds
// it to every edge, so the description leaves it out to stay under the cap.
const xmlEssentials = readShared("xml-essentials.md").trim()
  .replace("defaultLabelBackgroundColor=page;", "");

let shapes;
let icons;

export async function search(query, limit = 10)
{
  if (typeof query !== "string" || !query.trim()) throw new Error("Expected a shape query");
  if (!shapes)
  {
    const index = await loadShapeIndex(SHAPE_INDEX);
    shapes = { index, tags: buildTagMap(index) };
  }
  return searchShapes(shapes.index, shapes.tags, query, Math.min(limit || 10, 50));
}

export async function prepareXml(content, args, notes)
{

  // The XML passes to run: the arguments, plus any the model wrote into the
  // XML string instead of passing them (see leakedArguments).
  const xmlOptions =
  {
    postLayout: args?.postLayout,
    direction: args?.direction,
    routing: args?.routing,
  };

  // Fix the mechanical slips first, so that the normalizer and the passes
  // get XML they can parse — text around the diagram, `<` or a stray `&` in
  // attribute values, a layer that is its own parent. Byte-identical on a
  // well-formed diagram.
  try
  {
    const repaired = repairDiagramXml(content);
    const leaked = leakedArguments(repaired.trailing, XML_OPTION_VALUES);

    content = repaired.xml;

    for (const key of Object.keys(leaked))
    {
      if (xmlOptions[key] == null)
      {
        xmlOptions[key] = leaked[key];
      }
    }
  }
  catch (error)
  {
    console.error("[repair] skipped: " +
      (error instanceof Error ? error.message : String(error)));
  }

  // Icons by name. `icon=aws lambda` in a vertex style becomes the style of
  // the official icon, before the passes below treat it like any icon. A
  // name that matches nothing stays and gets a note.
  if (/(^|[;"'\s])icon\s*=/i.test(content))
  {
    try
    {
      if (!icons)
      {
        const { createIconResolver } = await import("../../shared/icon-resolver.js");
        const { ICON_TABLE, ICON_DATA } = await import("../../shared/icon-table.js");
        icons = createIconResolver(ICON_TABLE, ICON_DATA);
      }
      const resolved = icons.applyToXml(content);

      content = resolved.xml;

      for (const u of resolved.unresolved)
      {
        notes.push("NOTE: icon=" + u.name + (u.id != null ? " (cell " + u.id + ")" : "") +
          " matched no icon" + (u.container ?
            " for a container: only AWS groups (icon=aws vpc, aws private subnet, aws account, aws region, …) " +
            "can hold other shapes; style other containers yourself" :
            ": name the provider and the service as the provider calls it (icon=aws lambda, " +
            "icon=azure functions, icon=gcp pub sub, icon=kubernetes pod), or call search_shapes and use its style") +
          ". It is saved as a plain rectangle.");
      }
    }
    catch (error)
    {
      console.error("[icons] skipped: " +
        (error instanceof Error ? error.message : String(error)));
    }
  }

  // Repair the model before any pass sees it — edges to the nearest common
  // ancestor of their terminals (LLM XML parks them on the layer, which
  // renders fine but lays out wrong, jgraph/drawio-mcp#64), a geometry for
  // edges written without one (they don't render at all), and containers
  // grown around children they would clip. Same repairs as the desktop CLI's
  // --normalize, and doing them here keeps the layout itself free of
  // hierarchy side effects. Never throws: the normalizer leaves a page it
  // can't parse exactly as it was.
  try
  {
    content = normalizeDiagram(content).xml;
    content = snapWaypoints(content).xml;
    content = fitEdgeLabels(addLabelPerimeters(content).xml).xml;
  }
  catch (error)
  {
    // Structurally the diagram is still what the LLM sent - use it.
    console.error("[normalize] skipped: " +
      (error instanceof Error ? error.message : String(error)));
  }

  // Optional server-side passes. ELK places the vertices, libavoid only
  // re-routes the edges — the two are alternatives, but running both is
  // harmless (ELK first, then the router over its positions).
  if (xmlOptions.postLayout === "elk")
  {
    try
    {
      content = await layoutXml(content, { direction: xmlOptions.direction });
    }
    catch (error)
    {
      const reason = error instanceof Error ? error.message : String(error);

      throw new Error("the ELK layout pass could not run (" + reason + "), so no file was " +
        "written. Retry, or place the cells yourself and leave out postLayout.");
    }
  }

  if (xmlOptions.routing === "libavoid")
  {
    // routeXml never throws - it returns the original XML if routing isn't
    // applicable or anything fails.
    content = await routeXml(content);
  }

  return content;
}

// Define the tools
export const tools =
[
  {
    name: "open_drawio_xml",
    description:
      "Use XML for precise layouts, styling and stencils. Prefer open_drawio_mermaid for standard flowcharts and sequence diagrams.\n\n" +
      xmlEssentials + "\n" +
      "- AWS/Azure/GCP/K8s icons: icon=aws lambda in style; others: search_shapes style.\n" +
      "- Set postLayout \"elk\" for flowcharts, process and tree diagrams (ELK places nodes and " +
      "routes edges), or routing \"libavoid\" for hand-placed layouts whose edges would cross " +
      "shapes. Never both.\n\n" +
      "Only when the diagram needs layers, tags, metadata and placeholders, tables, " +
      "cross-functional grids or dark-mode colors, call get_drawio_reference with format " +
      "\"xml\" for the full reference.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        content:
        {
          type: "string",
          description:
            "The draw.io XML content in mxGraphModel format.",
        },
        postLayout:
        {
          type: "string",
          enum: ["elk"],
          description:
            "Optional full re-layout (ELK layered flow), applied server-side before the diagram opens. The only value is \"elk\". It PLACES the vertices — your x/y coordinates then only need to express rough direction — and routes the edges as part of the layout. Set it for every directional/hierarchical diagram: flowcharts, process and state diagrams, decision trees, pipelines. Omit it when the layout carries hand-crafted meaning (swimlanes, containers, architecture, UML), which is the usual reason to place cells by hand. Node sizes are kept exactly as you declare them; only positions change (and containers resize around their laid-out children).",
        },
        direction:
        {
          type: "string",
          enum: ["vertical", "horizontal"],
          description:
            "Flow direction for `postLayout: \"elk\"`: \"vertical\" (top-down, the default) or \"horizontal\" (left-to-right). Only meaningful together with `postLayout`.",
        },
        routing:
        {
          type: "string",
          enum: ["libavoid"],
          description:
            "Optional obstacle-avoiding orthogonal edge-routing pass (libavoid), applied server-side before the diagram opens. The only value is \"libavoid\". It keeps your vertex positions and only recomputes the connectors so they run in clean right-angle segments that route AROUND the boxes instead of cutting through them (draw.io's default router draws a straight/simple line with no obstacle avoidance). Set it for hand-placed diagrams where edges would otherwise cross shapes — architecture, network, deployment, UML, floor plans. Omit it for sparse layouts where connectors won't overlap anything. Treat `postLayout` and `routing` as alternatives: ELK already routes its own edges, so don't set both.",
        },
      },
      required: ["content"],
    },
  },
  {
    name: "open_drawio_csv",
    description:
      "Opens the draw.io editor with a diagram generated from CSV data. " +
      "The CSV format should follow draw.io's CSV import specification which allows " +
      "creating org charts, flowcharts, and other diagrams from tabular data.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        content:
        {
          type: "string",
          description:
            "The CSV content following draw.io's CSV import format.",
        },
      },
      required: ["content"],
    },
  },
  {
    name: "open_drawio_mermaid",
    description:
      "Opens the draw.io editor with a diagram generated from Mermaid.js syntax, " +
      "converted into an editable draw.io diagram. The recommended default for " +
      "flowcharts, sequence, class, state and ER diagrams, gantt charts, mind maps, " +
      "timelines, C4, architecture and the other types draw.io's Mermaid parser " +
      "supports (28 in all).\n\n" +
      "Call get_drawio_reference with format \"mermaid\" once before your first " +
      "Mermaid diagram in a conversation: it lists the header keyword and syntax " +
      "hints for every supported type (a misspelled header yields a blank " +
      "diagram) and flowchart styling.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        content:
        {
          type: "string",
          description:
            "The Mermaid.js diagram definition. " +
            "Example: 'graph TD; A-->B; B-->C;'",
        },
        postLayout:
        {
          type: "string",
          enum: ["elk"],
          description:
            "Optional ELK layered layout for Mermaid FLOWCHARTS. The only value is \"elk\". draw.io's native Mermaid parser does its own layout, but it produces cramped or unbalanced output once the diagram has any structural complexity — request \"elk\" whenever ANY of these holds: >= ~20 nodes, OR >= 3 decision diamonds (`{...}` shapes), OR any feedback/back-edges (an edge pointing back to an earlier node, e.g. an error path looping to a retry), OR >= 3 distinct endpoints. The flow direction follows the flowchart code (`flowchart TD/TB` vs `LR/RL`), so there is no direction field here. Ignored for non-flowchart diagram types (sequence, class, ER, gantt, …), which lay themselves out.",
        },
      },
      required: ["content"],
    },
  },
  {
    name: "get_drawio_reference",
    description:
      "Returns a full draw.io diagram generation reference as Markdown. Format \"mermaid\": " +
      "the header keyword and syntax hints for every Mermaid type draw.io supports, " +
      "flowchart styling and the ELK layout; call it once before the first Mermaid " +
      "diagram in a conversation. Format \"xml\": everything beyond the rules in the " +
      "open_drawio_xml description (layers, tags, metadata and placeholders, tables, " +
      "cross-functional grids, dark-mode colors, more styles and examples); only needed when a diagram uses " +
      "those. A reference stays valid for the rest of the conversation.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        format:
        {
          type: "string",
          enum: ["xml", "mermaid"],
          description: "Which reference to return: \"xml\" for open_drawio_xml, \"mermaid\" for open_drawio_mermaid.",
        },
      },
      required: ["format"],
    },
  },
  {
    name: "list_pages",
    description:
      "Lists the pages (diagrams) in a local .drawio file without loading full page content. " +
      "Returns each page's index, id, name, and approximate stored size in bytes. " +
      "Call this first on large multi-page files before get_page/set_page, so only the " +
      "page you actually need gets loaded into context.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        path:
        {
          type: "string",
          description: "Absolute or relative path to the local file. Must end in .drawio or .xml.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "get_page",
    description:
      "Reads one page (diagram) from a local .drawio file and returns its raw mxGraphModel " +
      "XML, decompressing it first if the file stores that page compressed. " +
      "Use list_pages first to find the index, name, or id of the page you need.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        path:
        {
          type: "string",
          description: "Absolute or relative path to the local file. Must end in .drawio or .xml.",
        },
        page:
        {
          type: "string",
          description:
            "Which page to read: a zero-based page index (e.g. \"0\"), the page's exact name, or the page's id as shown by list_pages.",
        },
      },
      required: ["path", "page"],
    },
  },
  {
    name: "set_page",
    description:
      "Replaces the content of one page (diagram) in a local .drawio file with new " +
      "mxGraphModel XML, leaving every other page in the file untouched. Compression of the " +
      "replaced page matches whatever that page's original compression state was. " +
      "Read the target with get_page in this session before writing. list_pages alone is insufficient.",
    inputSchema:
    {
      type: "object",
      properties:
      {
        path:
        {
          type: "string",
          description: "Absolute or relative path to the local file. Must end in .drawio or .xml.",
        },
        page:
        {
          type: "string",
          description:
            "Which page to replace: a zero-based page index (e.g. \"0\"), the page's exact name, or the page's id as shown by list_pages.",
        },
        content:
        {
          type: "string",
          description:
            "The new page content as plain mxGraphModel XML (uncompressed). Must be a single <mxGraphModel> element without any <diagram> tags.",
        },
      },
      required: ["path", "page", "content"],
    },
  },
];

// The values open_drawio_xml accepts for its pass options, from its schema —
// the only arguments recovered when a model writes them into the XML string.
const xmlToolProperties = tools.find(function(tool) { return tool.name === "open_drawio_xml"; }).inputSchema.properties;
const XML_OPTION_VALUES =
{
  postLayout: xmlToolProperties.postLayout.enum,
  direction: xmlToolProperties.direction.enum,
  routing: xmlToolProperties.routing.enum,
};

// create_drawio_file saves what open_drawio_xml would open: the same XML,
// options and passes, written to a new local .drawio file.
// Listed with the page tools, which change the file later.
tools.splice(tools.findIndex(function(tool) { return tool.name === "list_pages"; }), 0,
{
  name: "create_drawio_file",
  description:
    "Saves a diagram as a new local .drawio file, for when the user wants a diagram file " +
    "(for example in a project's docs) without opening an editor. " +
    "Write the XML as for open_drawio_xml: its rules, icon names, postLayout and routing apply here " +
    "too, and the same repairs run before the file is written. " +
    "Never replaces a file: to change an existing diagram use list_pages, get_page and set_page. " +
    "Open the file in draw.io Tauri.",
  inputSchema:
  {
    type: "object",
    properties:
    {
      path:
      {
        type: "string",
        description: "Path of the new file, absolute or relative to the server's working folder. " +
          "Must end in .drawio; its folder must exist and the file must not.",
      },
      content:
      {
        type: "string",
        description: "The draw.io XML: a single <mxGraphModel> element, saved as one page, " +
          "or an <mxfile> with one <diagram> per page.",
      },
      postLayout: xmlToolProperties.postLayout,
      direction: xmlToolProperties.direction,
      routing: xmlToolProperties.routing,
    },
    required: ["path", "content"],
  },
});

// search_shapes is always advertised; the index is loaded lazily on first call
// (local file in-repo, otherwise fetched from the CDN).
tools.push({
  name: "search_shapes",
  description:
    "Search the draw.io shape library by keywords. Returns matching shapes with " +
    "their exact style strings, dimensions, and titles. Covers ~10,000 built-in " +
    "stencils (cloud architecture, network topology, P&ID, electrical, Cisco, " +
    "Kubernetes, BPMN). Use ONLY for diagrams " +
    "that need industry-specific, branded, or pictorial icons. Do NOT use for " +
    "standard diagram types like flowcharts, UML, ERD, org charts, or mind maps — " +
    "these use basic geometric shapes (rectangles, diamonds, circles, cylinders) " +
    "that are already covered in the XML reference. Also skip if the user asks to " +
    "use basic/simple shapes or says not to search. The style string from the " +
    "results can be used directly in mxCell style attributes.",
  inputSchema:
  {
    type: "object",
    properties:
    {
      query:
      {
        type: "string",
        description:
          "Space-separated search keywords (e.g. 'pid globe valve', 'aws lambda', 'cisco router', 'kubernetes pod')",
      },
      limit:
      {
        type: "number",
        description: "Maximum number of results to return (default: 10, max: 50)",
      },
    },
    required: ["query"],
  },
});

for (const tool of tools.filter(t => t.name.startsWith("open_drawio_")))
{
  tool.description = "Open locally in draw.io Tauri on macOS. Returns a file path. " + tool.description;
}

export async function prepareDiagram(type, args, notes)
{
  let content = args.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("Expected diagram content");
  if (type === "xml") return toDrawioFile(await prepareXml(content, args, notes));
  if (type === "csv")
  {
    const { convertSource } = await import("../../shared/convert/index.js");
    const result = await convertSource("csv", content);
    if (!result.xml) throw new Error(result.error || result.reason || "Unsupported CSV. Use draw.io XML.");
    notes.push(...(result.warnings || []));
    return toDrawioFile(result.xml);
  }
  if (args.postLayout === "elk")
  {
    if (mermaidElk.isFlowchartSource(content)) content = mermaidElk.withElkLayout(content);
    else notes.push("NOTE: postLayout only applies to Mermaid flowcharts.");
  }
  return content;
}
