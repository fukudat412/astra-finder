// Selection ring: a camera-facing billboard with a pulsing annulus (DESIGN §3.6).

import { createProgram, floatAttrib, staticBuffer, uniformLocations } from "./glutil";
import { Mat4, Vec3 } from "./mat";
import { ringVert, ringFrag } from "./shaders";

export class Ring {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject | null;
  private u: Record<string, WebGLUniformLocation | null>;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = createProgram(gl, ringVert, ringFrag);
    this.u = uniformLocations(gl, this.prog, [
      "uViewProj",
      "uCenter",
      "uRight",
      "uUp",
      "uSize",
      "uRingR",
      "uColor",
      "uAlpha",
    ]);
    const corners = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    floatAttrib(gl, this.prog, "aCorner", staticBuffer(gl, corners), 2);
    gl.bindVertexArray(null);
  }

  draw(
    viewProj: Mat4,
    center: Vec3,
    right: Vec3,
    up: Vec3,
    size: number,
    time: number,
    color: [number, number, number]
  ): void {
    // Pulse: ring radius 0.72→0.9, alpha 0.8→0.3, period 1.6s (sin-eased).
    const phase = 0.5 + 0.5 * Math.sin((2 * Math.PI * time) / 1.6);
    this.drawStatic(viewProj, center, right, up, size, color, 0.72 + 0.18 * phase, 0.8 - 0.5 * phase);
  }

  /** Non-pulsing ring — the current-focus marker (v1.1 §3). */
  drawStatic(
    viewProj: Mat4,
    center: Vec3,
    right: Vec3,
    up: Vec3,
    size: number,
    color: [number, number, number],
    ringR: number,
    alpha: number
  ): void {
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.uViewProj, false, viewProj);
    gl.uniform3f(this.u.uCenter, center[0], center[1], center[2]);
    gl.uniform3f(this.u.uRight, right[0], right[1], right[2]);
    gl.uniform3f(this.u.uUp, up[0], up[1], up[2]);
    gl.uniform1f(this.u.uSize, size);
    gl.uniform1f(this.u.uRingR, ringR);
    gl.uniform3f(this.u.uColor, color[0], color[1], color[2]);
    gl.uniform1f(this.u.uAlpha, alpha);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }
}
