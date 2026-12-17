import { test } from "node:test";
import assert from "node:assert/strict";
import { getElkBridge } from "../src/elk-engine.js";
import { routeXml } from "../src/libavoid-pass.js";
import { search } from "../src/index.js";

test("drawing resources must be local and never fall back", async function()
{
  for (const value of ["", "https://invalid.example/asset", "/no-such-drawio-asset"])
  {
    process.env.DRAWIO_ELK_PATH = value;
    process.env.DRAWIO_ROUTING_PATH = value;
    process.env.DRAWIO_SHAPE_INDEX_PATH = value;
    const error = value.startsWith("/") ? /ENOENT/ : /absolute local file/;
    assert.throws(getElkBridge, error);
    await assert.rejects(routeXml("<mxGraphModel><root><mxCell/></root></mxGraphModel>"), error);
    await assert.rejects(search("aws"), error);
  }
});
