// GL context, pass ordering, and the frame loop (DESIGN §8). Depth is disabled
// throughout; ordering + additive blending is all we need.

import { ANCHOR_HEX, srgbToLinear } from "../constants";
import { GalaxyData } from "../galaxy";
import { Background } from "./background";
import { Lines } from "./lines";
import { Mat4, Vec3 } from "./mat";
import { paletteLinear } from "../constants";
import { Ring } from "./ring";
import { makeAnchors, makeStars, PointLayer, RenderCtx } from "./stars";
import { Camera } from "./camera";
import { Bloom } from "./bloom";

export interface Selection {
  kind: "star" | "anchor";
  index: number;
  pos: Vec3;
  category: number;
}

export class Renderer {
  gl: WebGL2RenderingContext;
  camera = new Camera();
  private background: Background;
  private stars: PointLayer;
  private anchors: PointLayer;
  private lines: Lines;
  private ring: Ring;
  private bloom: Bloom;

  galaxy: GalaxyData | null = null;
  private palette = paletteLinear();
  private anchorColor = srgbToLinear(ANCHOR_HEX);

  // Render state driven by the app.
  showLines = true;
  qualityLow = false;
  searchActive = false;
  hoverStar = -1;
  hoverAnchor = -1;
  filterCategory = -1;
  selection: Selection | null = null;

  onFrame?: (vp: Mat4, timeSec: number) => void;

  private canvas: HTMLCanvasElement;
  private prev = 0;
  private running = false;
  private hoverCurrentStar = -1;
  private hoverCurrentAnchor = -1;
  private hoverAmount = 0;
  private hoverVelocity = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      depth: false,
      powerPreference: "high-performance",
      premultipliedAlpha: false,
    });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;

    this.background = new Background(gl);
    this.stars = makeStars(gl);
    this.anchors = makeAnchors(gl);
    this.lines = new Lines(gl);
    this.ring = new Ring(gl);
    this.bloom = new Bloom(gl);

    this.resize();
  }

  setGalaxy(g: GalaxyData): void {
    this.galaxy = g;
    this.stars.uploadStars(g.stars);
    this.anchors.uploadAnchors(g.anchors);
    this.lines.upload(g.lines);
    this.updateGalaxyLook(g);
    this.selection = null;
    this.hoverStar = -1;
    this.hoverAnchor = -1;
  }

  private updateGalaxyLook(g: GalaxyData): void {
    const bytes = new Float64Array(10);
    for (let i = 0; i < g.stars.count; i++) {
      const cat = g.stars.category[i];
      bytes[cat] += g.nodes[g.stars.node_id[i]]?.bytes ?? 0;
    }
    const ranked = Array.from({ length: 10 }, (_, i) => i).sort((a, b) => bytes[b] - bytes[a]);
    const color = (cat: number): [number, number, number] => [
      this.palette[cat * 3], this.palette[cat * 3 + 1], this.palette[cat * 3 + 2],
    ];
    this.background.setNebulaColors(color(ranked[0]), color(ranked[1]));

    const p = g.stars.position;
    const a = g.anchors.position;
    if (g.stars.count + g.anchors.count === 0) {
      this.camera.setFrameBounds([0, 0, 0], 600);
      return;
    }
    const data = g.stars.count > 0 ? p : a;
    const count = g.stars.count > 0 ? g.stars.count : g.anchors.count;
    const center: Vec3 = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      center[0] += data[i * 3];
      center[1] += data[i * 3 + 1];
      center[2] += data[i * 3 + 2];
    }
    center[0] /= count;
    center[1] /= count;
    center[2] /= count;
    const distances = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      distances[i] = Math.hypot(
        data[i * 3] - center[0], data[i * 3 + 1] - center[1], data[i * 3 + 2] - center[2]
      );
    }
    distances.sort();
    const p98 = Math.max(0, Math.ceil(count * 0.98) - 1);
    const radius = Math.max(1, distances[p98]);
    this.camera.setFrameBounds(center, radius);
  }

  setStarFlags(flags: Uint8Array): void {
    this.stars.setFlags(flags);
  }

  pixelRatio(): number {
    return this.qualityLow ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  }

  resize(): void {
    const dpr = this.pixelRatio();
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
    this.bloom.resize(w, h);
    this.camera.aspect = w / h;
    this.camera.viewportH = h;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.prev = performance.now();
    const loop = (tMs: number) => {
      if (!this.running) return;
      this.frame(tMs);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private frame(tMs: number): void {
    const gl = this.gl;
    const dt = Math.min((tMs - this.prev) / 1000, 0.05);
    this.prev = tMs;

    this.camera.update(dt);
    this.updateHoverSpring(dt);
    const vp = this.camera.viewProj();
    const timeSec = tMs / 1000;

    const ctx: RenderCtx = {
      viewProj: vp,
      viewProjRot: this.camera.viewProjRot(),
      time: timeSec,
      pixelRatio: this.pixelRatio(),
      focalPx: this.camera.focalPx(),
      palette: this.palette,
      anchorColor: this.anchorColor,
      searchActive: this.searchActive,
      hoverStar: this.hoverCurrentStar,
      hoverAnchor: this.hoverCurrentAnchor,
      hoverAmount: this.hoverAmount,
      filterCategory: this.filterCategory,
      qualityLow: this.qualityLow,
    };

    this.bloom.begin();
    gl.clearColor(0.008, 0.01, 0.028, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this.background.draw(ctx);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

    if (this.showLines) this.lines.draw(ctx);

    this.stars.drawGlow(ctx);
    this.anchors.drawGlow(ctx);
    this.stars.drawCore(ctx);
    this.anchors.drawCore(ctx);

    if (this.selection) {
      const cat = this.selection.category;
      const color: [number, number, number] =
        this.selection.kind === "anchor"
          ? this.anchorColor
          : [this.palette[cat * 3], this.palette[cat * 3 + 1], this.palette[cat * 3 + 2]];
      this.ring.draw(
        vp,
        this.selection.pos,
        this.camera.right(),
        this.camera.up(),
        this.camera.dist * 0.03,
        timeSec,
        color
      );
    }

    this.bloom.end(!this.qualityLow);

    if (this.onFrame) this.onFrame(vp, timeSec);
  }

  private updateHoverSpring(dt: number): void {
    const desiredStar = this.hoverStar;
    const desiredAnchor = this.hoverAnchor;
    const hasDesired = desiredStar >= 0 || desiredAnchor >= 0;
    const changed = hasDesired &&
      (desiredStar !== this.hoverCurrentStar || desiredAnchor !== this.hoverCurrentAnchor);
    if (changed) {
      this.hoverCurrentStar = desiredStar;
      this.hoverCurrentAnchor = desiredAnchor;
      this.hoverAmount = 0;
      this.hoverVelocity = 0;
    }
    const target = hasDesired ? 1 : 0;
    const omega = 16;
    const y = this.hoverAmount - target;
    const j = this.hoverVelocity + omega * y;
    const decay = Math.exp(-omega * dt);
    this.hoverAmount = Math.max(0, Math.min(1, target + (y + j * dt) * decay));
    this.hoverVelocity = (this.hoverVelocity - omega * j * dt) * decay;
    if (!hasDesired && this.hoverAmount < 0.002) {
      this.hoverAmount = 0;
      this.hoverVelocity = 0;
      this.hoverCurrentStar = -1;
      this.hoverCurrentAnchor = -1;
    }
  }
}
