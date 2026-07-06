// Star / anchor point rendering: two additive passes (glow + core) over
// GL_POINTS (DESIGN §3.3). `PointLayer` is shared; `anchors.ts` wraps it with the
// cross-flare core shader.

import { AnchorArrays, StarArrays } from "../galaxy";
import { createProgram, uniformLocations } from "./glutil";
import { Mat4, Vec3 } from "./mat";
import { anchorCoreFrag, starCoreFrag, starGlowFrag, starVert } from "./shaders";

/** One expand/collapse animation over DFS ranges (v1.1 §2). */
export interface AnimState {
  starRange: [number, number];
  lineRange: [number, number];
  anchorRange: [number, number];
  origin: Vec3;
  t: number; // 0 = at origin/faded, 1 = in place
}

export interface RenderCtx {
  viewProj: Mat4;
  viewProjRot: Mat4;
  time: number;
  pixelRatio: number;
  focalPx: number;
  palette: Float32Array; // 30 floats
  anchorColor: [number, number, number];
  searchActive: boolean;
  hoverStar: number; // -1 or index
  hoverAnchor: number; // -1 or index
  hoverAmount: number; // critically damped 0..1 emphasis
  filterCategory: number; // -1 = none
  qualityLow: boolean;
  anim: AnimState | null;
}

const UNIFS = [
  "uViewProj",
  "uTime",
  "uPixelRatio",
  "uFocalPx",
  "uHoverIndex",
  "uHoverAmount",
  "uSearchActive",
  "uPointScale",
  "uPalette",
  "uIsAnchor",
  "uAnchorColor",
  "uFilterCategory",
  "uAnimStart",
  "uAnimEnd",
  "uAnimT",
  "uAnimOrigin",
];

export class PointLayer {
  private gl: WebGL2RenderingContext;
  private glow: WebGLProgram;
  private core: WebGLProgram;
  private glowU: Record<string, WebGLUniformLocation | null>;
  private coreU: Record<string, WebGLUniformLocation | null>;
  private vao: WebGLVertexArrayObject | null = null;
  private flagsBuf: WebGLBuffer | null = null;
  private visBuf: WebGLBuffer | null = null;
  private altSizeBuf: WebGLBuffer | null = null;
  count = 0;

  constructor(
    gl: WebGL2RenderingContext,
    private isAnchor: boolean,
    private hasFlags: boolean,
    coreFrag: string
  ) {
    this.gl = gl;
    this.glow = createProgram(gl, starVert, starGlowFrag);
    this.core = createProgram(gl, starVert, coreFrag);
    this.glowU = uniformLocations(gl, this.glow, UNIFS);
    this.coreU = uniformLocations(gl, this.core, UNIFS);
  }

  private makeBuffer(data: ArrayBufferView, dynamic = false): WebGLBuffer {
    const gl = this.gl;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    return b;
  }

  uploadStars(s: StarArrays): void {
    this.build(s.count, s.position, s.size, s.category, s.seed);
  }

  uploadAnchors(a: AnchorArrays): void {
    this.build(a.count, a.position, a.size, new Uint8Array(a.count), a.seed);
  }

  private build(
    count: number,
    position: Float32Array,
    size: Float32Array,
    category: Uint8Array,
    seed: Float32Array
  ): void {
    const gl = this.gl;
    this.count = count;
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    // location layout matches starVert.
    const pos = this.makeBuffer(position);
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const sz = this.makeBuffer(size);
    gl.bindBuffer(gl.ARRAY_BUFFER, sz);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);

    const cat = this.makeBuffer(category);
    gl.bindBuffer(gl.ARRAY_BUFFER, cat);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, false, 0, 0);

    const sd = this.makeBuffer(seed);
    gl.bindBuffer(gl.ARRAY_BUFFER, sd);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);

    if (this.hasFlags) {
      this.flagsBuf = this.makeBuffer(new Uint8Array(count), true);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.flagsBuf);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 1, gl.UNSIGNED_BYTE, false, 0, 0);
    } else {
      gl.disableVertexAttribArray(4);
      gl.vertexAttrib1f(4, 0);
    }

    // Visibility (v1.1 §1). Default: everything visible until told otherwise.
    const vis = new Uint8Array(count);
    vis.fill(1);
    this.visBuf = this.makeBuffer(vis, true);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.visBuf);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 1, gl.UNSIGNED_BYTE, false, 0, 0);

    // Condensed-star size (anchors only; stars keep the constant fallback).
    gl.disableVertexAttribArray(6);
    gl.vertexAttrib1f(6, 0);
    this.altSizeBuf = null;

    gl.bindVertexArray(null);
  }

  setFlags(flags: Uint8Array): void {
    if (!this.hasFlags || !this.flagsBuf) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.flagsBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, flags);
  }

  setVis(vis: Uint8Array): void {
    if (!this.visBuf) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.visBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vis);
  }

  /** Per-anchor condensed size (v1.1 §1); call once after uploadAnchors. */
  setAltSizes(sizes: Float32Array): void {
    const gl = this.gl;
    if (!this.vao) return;
    gl.bindVertexArray(this.vao);
    this.altSizeBuf = this.makeBuffer(sizes);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.altSizeBuf);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  private setCommon(
    u: Record<string, WebGLUniformLocation | null>,
    ctx: RenderCtx,
    pointScale: number,
    hoverIndex: number
  ): void {
    const gl = this.gl;
    gl.uniformMatrix4fv(u.uViewProj, false, ctx.viewProj);
    gl.uniform1f(u.uTime, ctx.time);
    gl.uniform1f(u.uPixelRatio, ctx.pixelRatio);
    gl.uniform1f(u.uFocalPx, ctx.focalPx);
    gl.uniform1i(u.uHoverIndex, hoverIndex);
    gl.uniform1f(u.uHoverAmount, ctx.hoverAmount);
    gl.uniform1i(u.uSearchActive, ctx.searchActive ? 1 : 0);
    gl.uniform1f(u.uPointScale, pointScale);
    gl.uniform3fv(u.uPalette, ctx.palette);
    gl.uniform1i(u.uIsAnchor, this.isAnchor ? 1 : 0);
    gl.uniform3f(u.uAnchorColor, ctx.anchorColor[0], ctx.anchorColor[1], ctx.anchorColor[2]);
    gl.uniform1i(u.uFilterCategory, ctx.filterCategory);
    const anim = ctx.anim;
    const range = anim ? (this.isAnchor ? anim.anchorRange : anim.starRange) : null;
    gl.uniform1i(u.uAnimStart, range ? range[0] : -1);
    gl.uniform1i(u.uAnimEnd, range ? range[1] : -1);
    gl.uniform1f(u.uAnimT, anim ? anim.t : 1);
    gl.uniform3f(
      u.uAnimOrigin,
      anim ? anim.origin[0] : 0,
      anim ? anim.origin[1] : 0,
      anim ? anim.origin[2] : 0
    );
  }

  private hover(ctx: RenderCtx): number {
    return this.isAnchor ? ctx.hoverAnchor : ctx.hoverStar;
  }

  drawGlow(ctx: RenderCtx): void {
    if (this.count === 0) return;
    const gl = this.gl;
    const scale = ctx.qualityLow ? 2.2 : 2.6;
    gl.useProgram(this.glow);
    this.setCommon(this.glowU, ctx, scale, this.hover(ctx));
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.bindVertexArray(null);
  }

  drawCore(ctx: RenderCtx): void {
    if (this.count === 0) return;
    const gl = this.gl;
    const scale = this.isAnchor ? 4.5 : 1.0;
    gl.useProgram(this.core);
    this.setCommon(this.coreU, ctx, scale, this.hover(ctx));
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.bindVertexArray(null);
  }
}

export function makeStars(gl: WebGL2RenderingContext): PointLayer {
  return new PointLayer(gl, false, true, starCoreFrag);
}

export function makeAnchors(gl: WebGL2RenderingContext): PointLayer {
  return new PointLayer(gl, true, false, anchorCoreFrag);
}
