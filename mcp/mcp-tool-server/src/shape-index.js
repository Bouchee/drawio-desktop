import { localSource } from "./local-source.js";

export function loadShapeIndex()
{
  const index = JSON.parse(localSource("DRAWIO_SHAPE_INDEX_PATH"));
  if (!Array.isArray(index) || index.length === 0) throw new Error("Invalid bundled shape index");
  return index;
}
