// Background: fullscreen radial gradient + a fixed far starfield of 1800 points
// on a distant sphere, following camera rotation only (DESIGN §3.5).

import { createProgram, floatAttrib, staticBuffer, uniformLocations } from "./glutil";
import { bgFrag, bgVert, farFrag, farVert } from "./shaders";
import { RenderCtx } from "./stars";

const FAR_COUNT = 1800;
const FAR_RADIUS = 4800;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Background {
  private gl: WebGL2RenderingContext;
  private bgProg: WebGLProgram;
  private farProg: WebGLProgram;
  private farVao: WebGLVertexArrayObject | null;
  private emptyVao: WebGLVertexArrayObject | null;
  private farU: Record<string, WebGLUniformLocation | null>;
  private bgU: Record<string, WebGLUniformLocation | null>;
  private nebulaA: [number, number, number] = [0.05, 0.09, 0.14];
  private nebulaB: [number, number, number] = [0.10, 0.05, 0.14];

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.bgProg = createProgram(gl, bgVert, bgFrag);
    this.bgU = uniformLocations(gl, this.bgProg, ["uNebulaA", "uNebulaB"]);
    this.farProg = createProgram(gl, farVert, farFrag);
    this.farU = uniformLocations(gl, this.farProg, ["uViewProjRot", "uTime", "uPixelRatio"]);
    this.emptyVao = gl.createVertexArray();

    // Generate the far stars deterministically (mulberry32, seed 42).
    const rnd = mulberry32(42);
    const pos = new Float32Array(FAR_COUNT * 3);
    const size = new Float32Array(FAR_COUNT);
    const seed = new Float32Array(FAR_COUNT);
    const tint = new Float32Array(FAR_COUNT);
    for (let i = 0; i < FAR_COUNT; i++) {
      const z = 2 * rnd() - 1;
      const t = 2 * Math.PI * rnd();
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      pos[i * 3] = r * Math.cos(t) * FAR_RADIUS;
      pos[i * 3 + 1] = z * FAR_RADIUS;
      pos[i * 3 + 2] = r * Math.sin(t) * FAR_RADIUS;
      size[i] = 0.8 + 0.8 * rnd(); // 0.8..1.6 px
      seed[i] = rnd();
      tint[i] = rnd() < 0.3 ? 1 : 0; // white↔blue 7:3
    }

    this.farVao = gl.createVertexArray();
    gl.bindVertexArray(this.farVao);
    floatAttrib(gl, this.farProg, "aPos", staticBuffer(gl, pos), 3);
    floatAttrib(gl, this.farProg, "aSize", staticBuffer(gl, size), 1);
    floatAttrib(gl, this.farProg, "aSeed", staticBuffer(gl, seed), 1);
    floatAttrib(gl, this.farProg, "aTint", staticBuffer(gl, tint), 1);
    gl.bindVertexArray(null);
  }

  setNebulaColors(a: [number, number, number], b: [number, number, number]): void {
    this.nebulaA = a;
    this.nebulaB = b;
  }

  draw(ctx: RenderCtx): void {
    const gl = this.gl;

    // Gradient — opaque, first, no blend.
    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProg);
    gl.uniform3f(this.bgU.uNebulaA, this.nebulaA[0], this.nebulaA[1], this.nebulaA[2]);
    gl.uniform3f(this.bgU.uNebulaB, this.nebulaB[0], this.nebulaB[1], this.nebulaB[2]);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Far starfield — additive, rotation-only.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(this.farProg);
    gl.uniformMatrix4fv(this.farU.uViewProjRot, false, ctx.viewProjRot);
    gl.uniform1f(this.farU.uTime, ctx.time);
    gl.uniform1f(this.farU.uPixelRatio, ctx.pixelRatio);
    gl.bindVertexArray(this.farVao);
    gl.drawArrays(gl.POINTS, 0, FAR_COUNT);
    gl.bindVertexArray(null);
  }
}
