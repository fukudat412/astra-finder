// Faint halo discs around condensed (collapsed) dirs — the "there's more
// inside" hint (v1.1 §1). Rebuilt on every expand/collapse; count is small.

import { HaloInfo } from "../expansion";
import { createProgram, uniformLocations } from "./glutil";
import { haloFrag, haloVert } from "./shaders";
import { RenderCtx } from "./stars";

export class Halos {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null>;
  private vao: WebGLVertexArrayObject | null = null;
  private count = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = createProgram(gl, haloVert, haloFrag);
    this.u = uniformLocations(gl, this.prog, [
      "uViewProj", "uPixelRatio", "uFocalPx", "uPalette",
    ]);
  }

  set(halos: HaloInfo[]): void {
    const gl = this.gl;
    this.count = halos.length;
    if (this.vao) {
      gl.deleteVertexArray(this.vao);
      this.vao = null;
    }
    if (this.count === 0) return;

    const pos = new Float32Array(this.count * 3);
    const r = new Float32Array(this.count);
    const cat = new Uint8Array(this.count);
    halos.forEach((h, i) => {
      pos[i * 3] = h.x;
      pos[i * 3 + 1] = h.y;
      pos[i * 3 + 2] = h.z;
      r[i] = h.r;
      cat[i] = h.category;
    });

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const attach = (data: ArrayBufferView, loc: number, size: number, type: number): void => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, false, 0, 0);
    };
    attach(pos, 0, 3, gl.FLOAT);
    attach(r, 1, 1, gl.FLOAT);
    attach(cat, 2, 1, gl.UNSIGNED_BYTE);
    gl.bindVertexArray(null);
  }

  draw(ctx: RenderCtx): void {
    if (this.count === 0 || !this.vao) return;
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.uViewProj, false, ctx.viewProj);
    gl.uniform1f(this.u.uPixelRatio, ctx.pixelRatio);
    gl.uniform1f(this.u.uFocalPx, ctx.focalPx);
    gl.uniform3fv(this.u.uPalette, ctx.palette);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.bindVertexArray(null);
  }
}
