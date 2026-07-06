// Anchor stars = the gold main-star of each constellation, rendered by a
// `PointLayer` configured with the cross-flare core shader (DESIGN §3.3).

import { makeAnchors, PointLayer } from "./stars";

export function createAnchors(gl: WebGL2RenderingContext): PointLayer {
  return makeAnchors(gl);
}
