// Thresholded half-resolution bloom: scene FBO -> bright extract -> separable
// Gaussian blur -> tone-mapped composite. Low quality skips only bloom.

import { createProgram, uniformLocations } from "./glutil";
import { bloomCompositeFrag, blurFrag, brightFrag, postVert } from "./shaders";

interface Target {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
}

export class Bloom {
  private scene: Target | null = null;
  private ping: Target | null = null;
  private pong: Target | null = null;
  private emptyVao: WebGLVertexArrayObject;
  private extract: WebGLProgram;
  private blur: WebGLProgram;
  private composite: WebGLProgram;
  private extractU: Record<string, WebGLUniformLocation | null>;
  private blurU: Record<string, WebGLUniformLocation | null>;
  private compositeU: Record<string, WebGLUniformLocation | null>;
  private width = 1;
  private height = 1;
  private bloomW = 1;
  private bloomH = 1;
  private hdrSupported: boolean;

  constructor(private gl: WebGL2RenderingContext) {
    this.emptyVao = gl.createVertexArray()!;
    this.hdrSupported = !!gl.getExtension("EXT_color_buffer_float");
    this.extract = createProgram(gl, postVert, brightFrag);
    this.blur = createProgram(gl, postVert, blurFrag);
    this.composite = createProgram(gl, postVert, bloomCompositeFrag);
    this.extractU = uniformLocations(gl, this.extract, ["uTexture", "uThreshold"]);
    this.blurU = uniformLocations(gl, this.blur, ["uTexture", "uDirection"]);
    this.compositeU = uniformLocations(gl, this.composite, [
      "uScene", "uBloom", "uIntensity", "uExposure",
    ]);
  }

  private destroy(target: Target | null): void {
    if (!target) return;
    this.gl.deleteFramebuffer(target.fbo);
    this.gl.deleteTexture(target.texture);
  }

  private target(width: number, height: number, hdr = false): Target {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const useHdr = hdr && this.hdrSupported;
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      useHdr ? gl.RGBA16F : gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      useHdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null
    );
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Bloom framebuffer is incomplete");
    }
    return { texture, fbo };
  }

  resize(width: number, height: number): void {
    width = Math.max(1, width);
    height = Math.max(1, height);
    if (width === this.width && height === this.height && this.scene) return;
    this.width = width;
    this.height = height;
    this.bloomW = Math.max(1, Math.floor(width / 2));
    this.bloomH = Math.max(1, Math.floor(height / 2));
    this.destroy(this.scene);
    this.destroy(this.ping);
    this.destroy(this.pong);
    this.scene = this.target(width, height, true);
    this.ping = this.target(this.bloomW, this.bloomH);
    this.pong = this.target(this.bloomW, this.bloomH);
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
  }

  begin(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene!.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }

  private pass(program: WebGLProgram, source: WebGLTexture, target: Target | null, width: number, height: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  end(enableBloom: boolean): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);

    if (enableBloom) {
      gl.useProgram(this.extract);
      gl.uniform1i(this.extractU.uTexture, 0);
      gl.uniform1f(this.extractU.uThreshold, 0.75);
      this.pass(this.extract, this.scene!.texture, this.ping, this.bloomW, this.bloomH);

      // Compact halo: approximately 1/450 of the full-resolution viewport.
      const radiusPx = Math.max(1.0, Math.max(this.width, this.height) / 450) * 0.5;
      gl.useProgram(this.blur);
      gl.uniform1i(this.blurU.uTexture, 0);
      gl.uniform2f(this.blurU.uDirection, radiusPx / this.bloomW, 0);
      this.pass(this.blur, this.ping!.texture, this.pong, this.bloomW, this.bloomH);
      gl.useProgram(this.blur);
      gl.uniform2f(this.blurU.uDirection, 0, radiusPx / this.bloomH);
      this.pass(this.blur, this.pong!.texture, this.ping, this.bloomW, this.bloomH);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.composite);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene!.texture);
    gl.uniform1i(this.compositeU.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ping!.texture);
    gl.uniform1i(this.compositeU.uBloom, 1);
    gl.uniform1f(this.compositeU.uIntensity, enableBloom ? 0.19 : 0);
    gl.uniform1f(this.compositeU.uExposure, 1.2);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
}
