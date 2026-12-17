import { localSource } from "./local-source.js";

let bridge;

export function getElkBridge()
{
  if (!bridge)
  {
    // The editor bundle installs its bridge as browser globals.
    (0, eval)(localSource("DRAWIO_ELK_PATH"));
    const { ELK, ElkLayout } = globalThis;
    if (typeof ELK !== "function" || typeof ElkLayout !== "function" || !ElkLayout.MENU_PRESETS)
    {
      throw new Error("Missing ELK bridge in bundled drawio-elk.min.js");
    }
    bridge = { ELK, ElkLayout };
  }
  return bridge;
}
