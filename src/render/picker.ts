// Screen-space picking (DESIGN §7.1). Runs only on pointer events, projecting
// all stars + anchors once and returning the nearest within a pixel radius.

import { GalaxyData } from "../galaxy";
import { Mat4, transformPoint } from "./mat";

export interface PickResult {
  kind: "star" | "anchor";
  index: number;
  nodeId: number;
}

const STAR_RADIUS = 10;
const ANCHOR_RADIUS = 14;

export interface PickVisibility {
  stars?: Uint8Array; // 0 = hidden (v1.1 §1)
  anchors?: Uint8Array;
}

export function pick(
  g: GalaxyData,
  vp: Mat4,
  mx: number,
  my: number,
  cssW: number,
  cssH: number,
  vis?: PickVisibility
): PickResult | null {
  let bestD = Infinity;
  let bestZ = Infinity;
  let best: PickResult | null = null;

  const scan = (
    pos: Float32Array,
    count: number,
    nodeIds: Uint32Array,
    kind: "star" | "anchor",
    radius: number,
    visible?: Uint8Array
  ) => {
    for (let i = 0; i < count; i++) {
      if (visible && visible[i] === 0) continue;
      const c = transformPoint(vp, [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
      if (c[3] <= 0) continue; // behind the camera
      const inv = 1 / c[3];
      const sx = (c[0] * inv * 0.5 + 0.5) * cssW;
      const sy = (1 - (c[1] * inv * 0.5 + 0.5)) * cssH;
      const d = Math.hypot(sx - mx, sy - my);
      if (d > radius) continue;
      const z = c[2] * inv;
      if (d < bestD - 0.5 || (Math.abs(d - bestD) <= 0.5 && z < bestZ)) {
        bestD = d;
        bestZ = z;
        best = { kind, index: i, nodeId: nodeIds[i] };
      }
    }
  };

  // Anchors first so, at equal distance, the main star is easy to grab.
  scan(g.anchors.position, g.anchors.count, g.anchors.node_id, "anchor", ANCHOR_RADIUS, vis?.anchors);
  scan(g.stars.position, g.stars.count, g.stars.node_id, "star", STAR_RADIUS, vis?.stars);
  return best;
}
