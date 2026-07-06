// Folder labels projected from anchor positions each frame (DESIGN §5.1).
// DOM overlay, not GL: crisp text, cheap at ≤40 visible.

import { CATEGORY_HEX } from "../constants";
import { GalaxyData } from "../galaxy";
import { Mat4, transformPoint } from "../render/mat";

const MAX_VISIBLE = 40;
const MIN_SR = 24;
const GRID_W = 64;
const GRID_H = 24;

interface LabelInfo {
  x: number;
  y: number;
  z: number;
  r: number;
  text: string;
  nodeId: number;
  color: string;
}

function labelColor(catHex: string): string {
  const n = parseInt(catHex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * 0.55);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `rgba(${r},${g},${b},0.75)`;
}

export class Labels {
  private container: HTMLElement;
  private pool: HTMLDivElement[] = [];
  private infos: LabelInfo[] = [];
  visible = true;
  onLabelClick?: (nodeId: number) => void;
  /** Collapse-model gate (v1.1 §1): 0 hidden, 1 normal, 2 condensed. */
  visFn?: (nodeId: number) => number;

  constructor(container: HTMLElement) {
    this.container = container;
    container.addEventListener("click", (e) => {
      const el = (e.target as HTMLElement).closest(".label") as HTMLElement | null;
      if (el && el.dataset.nodeid && this.onLabelClick) {
        this.onLabelClick(parseInt(el.dataset.nodeid, 10));
      }
    });
  }

  setGalaxy(g: GalaxyData): void {
    this.infos = [];
    const L = g.labels;
    for (let i = 0; i < L.count; i++) {
      const nodeId = L.node_id[i];
      const node = g.nodes[nodeId];
      this.infos.push({
        x: L.position[i * 3],
        y: L.position[i * 3 + 1],
        z: L.position[i * 3 + 2],
        r: node.cluster?.r ?? 12,
        text: L.text[i],
        nodeId,
        color: labelColor(CATEGORY_HEX[node.category] ?? CATEGORY_HEX[9]),
      });
    }
  }

  private ensurePool(n: number): void {
    while (this.pool.length < n) {
      const el = document.createElement("div");
      el.className = "label";
      el.style.opacity = "0";
      this.container.appendChild(el);
      this.pool.push(el);
    }
  }

  update(vp: Mat4, cssW: number, cssH: number, focalPx: number): void {
    if (!this.visible) {
      for (const el of this.pool) el.style.opacity = "0";
      return;
    }

    const occupied = new Set<string>();
    const maxSr = cssH * 0.9;
    let used = 0;

    // infos are importance-desc from the backend.
    for (const info of this.infos) {
      if (used >= MAX_VISIBLE) break;
      const vis = this.visFn ? this.visFn(info.nodeId) : 1;
      if (vis === 0) continue;
      const c = transformPoint(vp, [info.x, info.y, info.z]);
      if (c[3] <= 0) continue;
      const inv = 1 / c[3];
      const sx = (c[0] * inv * 0.5 + 0.5) * cssW;
      const sy = (1 - (c[1] * inv * 0.5 + 0.5)) * cssH;
      if (sx < -80 || sx > cssW + 80 || sy < -40 || sy > cssH + 40) continue;

      // Condensed dirs are the overview's landmarks — let their labels pass the
      // minimum-size gate even though the cluster renders as a single star.
      let sr = (info.r * focalPx) / c[3];
      if (vis === 2) sr = Math.max(sr, MIN_SR * 1.3);
      if (sr < MIN_SR || sr > maxSr) continue;

      // Fade near the range edges (±20%).
      let fade = 1;
      if (sr < MIN_SR * 1.2) fade = (sr - MIN_SR) / (MIN_SR * 0.2);
      else if (sr > maxSr * 0.8) fade = (maxSr - sr) / (maxSr * 0.2);
      fade = Math.max(0, Math.min(1, fade));
      if (fade <= 0.01) continue;

      // Grid-based collision avoidance. Reserve every cell touched by the
      // label's estimated text box, while preserving backend importance order.
      const boxW = Math.min(240, Math.max(44, info.text.length * 7.2 + 14));
      const boxH = 18;
      const left = sx - boxW / 2;
      const right = sx + boxW / 2;
      const top = sy + 12;
      const bottom = top + boxH;
      const x0 = Math.floor(left / GRID_W);
      const x1 = Math.floor(right / GRID_W);
      const y0 = Math.floor(top / GRID_H);
      const y1 = Math.floor(bottom / GRID_H);
      let collide = false;
      for (let gy = y0; gy <= y1 && !collide; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          if (occupied.has(`${gx}:${gy}`)) { collide = true; break; }
        }
      }
      if (collide) continue;
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) occupied.add(`${gx}:${gy}`);
      }

      this.ensurePool(used + 1);
      const el = this.pool[used];
      el.textContent = info.text;
      el.dataset.nodeid = String(info.nodeId);
      el.style.color = info.color;
      el.style.transform = `translate(-50%, 0) translate3d(${sx}px, ${sy + 14}px, 0)`;
      el.style.opacity = String(0.9 * fade);
      used++;
    }

    for (let i = used; i < this.pool.length; i++) this.pool[i].style.opacity = "0";
  }
}
