// Bottom-right minimap (v1.1 §3): fixed top-down (XZ) overview of the level-1
// constellations, a crosshair at the camera target, and the visible extent.
// 2D canvas — a few dozen dots, redrawn per frame at negligible cost.

import { CATEGORY_HEX } from "../constants";
import { GalaxyData } from "../galaxy";
import { Camera } from "../render/camera";
import { clamp } from "../render/mat";

const FOV = (55 * Math.PI) / 180;

interface Dot {
  x: number; // world XZ
  z: number;
  r: number;
  color: string;
}

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dots: Dot[] = [];
  private scale = 1; // world → px
  private cx = 0; // world center
  private cz = 0;
  visible = true;

  onJump?: (x: number, z: number) => void;

  constructor(canvas: HTMLCanvasElement, private camera: Camera) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    canvas.addEventListener("click", (e) => {
      const r = canvas.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * canvas.width;
      const py = ((e.clientY - r.top) / r.height) * canvas.height;
      this.onJump?.(
        this.cx + (px - canvas.width / 2) / this.scale,
        this.cz + (py - canvas.height / 2) / this.scale
      );
    });
  }

  setGalaxy(g: GalaxyData): void {
    this.dots = [];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const n of g.nodes) {
      if (n.kind !== 1 || !n.cluster) continue;
      const depth = n.parent == null ? 0 : g.nodes[n.parent].parent == null ? 1 : 2;
      if (depth > 1) continue; // level-0/1 only: the constellation overview
      this.dots.push({
        x: n.cluster.x,
        z: n.cluster.z,
        r: n.cluster.r,
        color: CATEGORY_HEX[n.category] ?? CATEGORY_HEX[9],
      });
      minX = Math.min(minX, n.cluster.x - n.cluster.r);
      maxX = Math.max(maxX, n.cluster.x + n.cluster.r);
      minZ = Math.min(minZ, n.cluster.z - n.cluster.r);
      maxZ = Math.max(maxZ, n.cluster.z + n.cluster.r);
    }
    if (this.dots.length === 0) {
      minX = -600; maxX = 600; minZ = -600; maxZ = 600;
    }
    this.cx = (minX + maxX) / 2;
    this.cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxZ - minZ, 1);
    this.scale = (Math.min(this.canvas.width, this.canvas.height) * 0.86) / span;
  }

  update(): void {
    if (!this.visible) return;
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const toPx = (x: number, z: number): [number, number] => [
      w / 2 + (x - this.cx) * this.scale,
      h / 2 + (z - this.cz) * this.scale,
    ];

    for (const d of this.dots) {
      const [px, py] = toPx(d.x, d.z);
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1.5, d.r * this.scale * 0.35), 0, Math.PI * 2);
      ctx.fillStyle = d.color + "55";
      ctx.fill();
    }

    // Visible extent: dist * tan(fov/2) around the target.
    const [tx, ty] = toPx(this.camera.target[0], this.camera.target[2]);
    const viewR = clamp(this.camera.dist * Math.tan(FOV / 2) * this.scale, 4, w);
    ctx.beginPath();
    ctx.arc(tx, ty, viewR, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,227,179,0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Crosshair at the camera target.
    ctx.strokeStyle = "rgba(255,227,179,0.8)";
    ctx.beginPath();
    ctx.moveTo(tx - 4, ty); ctx.lineTo(tx + 4, ty);
    ctx.moveTo(tx, ty - 4); ctx.lineTo(tx, ty + 4);
    ctx.stroke();
  }
}
