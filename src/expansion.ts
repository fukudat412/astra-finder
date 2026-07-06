// Collapse model (v1.1 §1): per-dir expanded state → per-star/line/anchor
// visibility, recomputed as one DFS over the subtree ranges. Anchors use a
// tri-state: 0 hidden, 1 normal (expanded dir), 2 condensed star.

import { GalaxyData, GalaxyNode } from "./galaxy";

export const VIS_HIDDEN = 0;
export const VIS_NORMAL = 1;
export const VIS_CONDENSED = 2;

/** Condensed-star size (v1.1 §1): clamp(6 + 2.2·log10(1 + bytes/1MB), 6, 18). */
export function condensedSize(bytes: number): number {
  const s = 6 + 2.2 * Math.log10(1 + bytes / 1_048_576);
  return Math.max(6, Math.min(18, s));
}

export interface HaloInfo {
  x: number;
  y: number;
  z: number;
  r: number; // world radius = cluster.r * 0.6
  category: number;
}

export class Expansion {
  private g: GalaxyData;
  private depth: Int32Array; // by node id
  expanded: Uint8Array; // by node id, dirs only meaningful
  starVis: Uint8Array;
  lineVis: Uint8Array;
  anchorVis: Uint8Array;
  /** Fires after every recompute (visibility buffers changed). */
  onChange?: () => void;

  constructor(g: GalaxyData) {
    this.g = g;
    const n = g.nodes.length;
    this.expanded = new Uint8Array(n);
    this.depth = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const p = g.nodes[i].parent;
      this.depth[i] = p == null ? 0 : this.depth[p] + 1;
    }
    // Initial state: depth ≤ 1 expanded (root + its direct child dirs).
    for (let i = 0; i < n; i++) {
      if (g.nodes[i].kind === 1 && this.depth[i] <= 1) this.expanded[i] = 1;
    }
    this.starVis = new Uint8Array(g.stars.count);
    this.lineVis = new Uint8Array(g.lines.count);
    this.anchorVis = new Uint8Array(g.anchors.count);
    this.recompute();
  }

  nodeDepth(id: number): number {
    return this.depth[id];
  }

  isExpanded(id: number): boolean {
    return this.expanded[id] === 1;
  }

  /** A dir is on-screen iff every ancestor is expanded. */
  isVisibleDir(id: number): boolean {
    let p = this.g.nodes[id].parent;
    while (p != null) {
      if (!this.expanded[p]) return false;
      p = this.g.nodes[p].parent;
    }
    return true;
  }

  setExpanded(id: number, on: boolean): void {
    if (this.g.nodes[id].kind !== 1) return;
    if (id === 0 && !on) return; // the root never collapses
    this.expanded[id] = on ? 1 : 0;
    this.recompute();
  }

  /** Expand every ancestor of `id` (used by search / tree jumps). */
  expandAncestors(id: number): void {
    let changed = false;
    let p = this.g.nodes[id].parent;
    while (p != null) {
      if (!this.expanded[p]) {
        this.expanded[p] = 1;
        changed = true;
      }
      p = this.g.nodes[p].parent;
    }
    if (changed) this.recompute();
  }

  expandAll(): void {
    for (let i = 0; i < this.g.nodes.length; i++) {
      if (this.g.nodes[i].kind === 1) this.expanded[i] = 1;
    }
    this.recompute();
  }

  /** Visible condensed dirs → halo discs (v1.1 §1). */
  halos(): HaloInfo[] {
    const out: HaloInfo[] = [];
    const walk = (id: number): void => {
      const node = this.g.nodes[id];
      if (!this.expanded[id]) {
        if (node.cluster) {
          out.push({
            x: node.cluster.x,
            y: node.cluster.y,
            z: node.cluster.z,
            r: node.cluster.r * 0.6,
            category: node.category,
          });
        }
        return;
      }
      for (const c of this.childDirs(id)) walk(c);
    };
    walk(0);
    return out;
  }

  private childDirsCache = new Map<number, number[]>();
  private childDirs(id: number): number[] {
    let c = this.childDirsCache.get(id);
    if (!c) {
      c = [];
      for (const n of this.g.nodes) {
        if (n.kind === 1 && n.parent === id) c.push(n.id);
      }
      this.childDirsCache.set(id, c);
    }
    return c;
  }

  /** One DFS from the root rewrites all three visibility arrays. */
  recompute(): void {
    this.starVis.fill(0);
    this.lineVis.fill(0);
    this.anchorVis.fill(0);

    const g = this.g;
    const visit = (id: number): void => {
      const node = g.nodes[id] as Required<Pick<GalaxyNode, "anchor_range">> & GalaxyNode;
      const ar = node.anchor_range!;
      if (!this.expanded[id]) {
        // Condensed: only this dir's own anchor, boosted.
        this.anchorVis[ar[0]] = VIS_CONDENSED;
        return;
      }
      this.anchorVis[ar[0]] = VIS_NORMAL;
      // Direct stars/lines: prefix of the subtree range before the first
      // child dir's range starts (emission order: lines+stars, then children).
      const sr = node.star_range!;
      const lr = node.line_range!;
      const kids = this.childDirs(id);
      let starEnd = sr[1];
      let lineEnd = lr[1];
      if (kids.length > 0) {
        starEnd = g.nodes[kids[0]].star_range![0];
        lineEnd = g.nodes[kids[0]].line_range![0];
      }
      this.starVis.fill(1, sr[0], starEnd);
      this.lineVis.fill(1, lr[0], lineEnd);
      for (const c of kids) visit(c);
    };
    if (g.nodes.length > 0 && g.nodes[0].kind === 1 && g.nodes[0].anchor_range) visit(0);
    this.onChange?.();
  }
}
