// Constellation lines: MST star-links (kind 0) and anchor-to-anchor skeleton
// (kind 1), expanded into 1.5px screen-space ribbons (DESIGN §10-3).

import { LineArrays } from "../galaxy";
import { createProgram, staticBuffer, uniformLocations } from "./glutil";
import { RenderCtx } from "./stars";
import { lineVert, lineFrag } from "./shaders";

export class Lines {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject | null = null;
  private u: Record<string, WebGLUniformLocation | null>;
  private count = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = createProgram(gl, lineVert, lineFrag);
    this.u = uniformLocations(gl, this.prog, [
      "uViewProj", "uViewport", "uPixelRatio", "uPalette", "uAnchorColor",
    ]);
  }

  private instanceAttrib(name: string, data: Float32Array, size: number): void {
    const gl = this.gl;
    const loc = gl.getAttribLocation(this.prog, name);
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, staticBuffer(gl, data));
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, 1);
  }

  upload(lines: LineArrays): void {
    const gl = this.gl;
    const count = lines.count;
    this.count = count;
    const start = new Float32Array(count * 3);
    const end = new Float32Array(count * 3);
    const cat = new Float32Array(count);
    const kind = new Float32Array(count);
    const alpha = new Float32Array(count);
    const degree = new Map<string, number>();
    const endpointKey = (offset: number) =>
      `${lines.position[offset]},${lines.position[offset + 1]},${lines.position[offset + 2]}`;
    for (let i = 0; i < count; i++) {
      const a = endpointKey(i * 6);
      const b = endpointKey(i * 6 + 3);
      degree.set(a, (degree.get(a) ?? 0) + 1);
      degree.set(b, (degree.get(b) ?? 0) + 1);
    }
    for (let i = 0; i < count; i++) {
      start.set(lines.position.subarray(i * 6, i * 6 + 3), i * 3);
      end.set(lines.position.subarray(i * 6 + 3, i * 6 + 6), i * 3);
      cat[i] = lines.category[i];
      kind[i] = lines.kind[i];
      const hubDegree = Math.max(
        degree.get(endpointKey(i * 6)) ?? 1,
        degree.get(endpointKey(i * 6 + 3)) ?? 1
      );
      alpha[i] = hubDegree > 24 ? Math.sqrt(24 / hubDegree) : 1;
    }
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.instanceAttrib("aStart", start, 3);
    this.instanceAttrib("aEnd", end, 3);
    this.instanceAttrib("aCategory", cat, 1);
    this.instanceAttrib("aKind", kind, 1);
    this.instanceAttrib("aAlpha", alpha, 1);
    gl.bindVertexArray(null);
  }

  draw(ctx: RenderCtx): void {
    if (this.count === 0) return;
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.uViewProj, false, ctx.viewProj);
    gl.uniform2f(this.u.uViewport, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1f(this.u.uPixelRatio, ctx.pixelRatio);
    gl.uniform3fv(this.u.uPalette, ctx.palette);
    gl.uniform3f(this.u.uAnchorColor, ctx.anchorColor[0], ctx.anchorColor[1], ctx.anchorColor[2]);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.bindVertexArray(null);
  }
}
