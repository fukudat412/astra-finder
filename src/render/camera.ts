// Spherical orbit camera (DESIGN §6): inertia, zoom-to-cursor, focus tweens,
// idle drift. All motion is damped — never linear/constant.

import {
  Mat4,
  Vec3,
  clamp,
  lookAt,
  multiply,
  perspective,
  vadd,
  vcross,
  vlerp,
  vnorm,
  vscale,
  vsub,
} from "./mat";

const FOV = (55 * Math.PI) / 180;
const NEAR = 0.5;
const FAR = 12000;
const PHI_MIN = 0.16;
const PHI_MAX = 2.98;
const DIST_MIN = 30;
const DIST_MAX = 5000;
const TARGET_CLAMP = 1500;

interface Tween {
  active: boolean;
  elapsed: number;
  dur: number;
  fromT: Vec3;
  toT: Vec3;
  fromDist: number;
  toDist: number;
}

export class Camera {
  target: Vec3 = [0, 0, 0];
  theta = 0.6;
  phi = 1.15;
  dist = 1600;

  private velTheta = 0;
  private velPhi = 0;
  private dragging = false;
  private zoomActive = false;
  private zoomDistTarget = this.dist;
  private zoomTargetTarget: Vec3 = [0, 0, 0];
  private zoomDistVelocity = 0;
  private zoomTargetVelocity: Vec3 = [0, 0, 0];
  private frameCenter: Vec3 = [0, 0, 0];
  private frameRadius = 600;

  private idleTime = 0;
  driftEnabled = true;

  private tween: Tween = {
    active: false,
    elapsed: 0,
    dur: 0.8,
    fromT: [0, 0, 0],
    toT: [0, 0, 0],
    fromDist: 0,
    toDist: 0,
  };

  aspect = 1;
  viewportH = 1;

  dir(): Vec3 {
    const sp = Math.sin(this.phi);
    return [sp * Math.cos(this.theta), Math.cos(this.phi), sp * Math.sin(this.theta)];
  }

  eye(): Vec3 {
    return vadd(this.target, vscale(this.dir(), this.dist));
  }

  forward(): Vec3 {
    return vnorm(vsub(this.target, this.eye()));
  }

  right(): Vec3 {
    return vnorm(vcross(this.forward(), [0, 1, 0]));
  }

  up(): Vec3 {
    return vcross(this.right(), this.forward());
  }

  focalPx(): number {
    return this.viewportH / 2 / Math.tan(FOV / 2);
  }

  viewProj(): Mat4 {
    const proj = perspective(FOV, this.aspect, NEAR, FAR);
    const view = lookAt(this.eye(), this.target, [0, 1, 0]);
    return multiply(proj, view);
  }

  /** Rotation-only view-proj for the infinitely-distant far starfield. */
  viewProjRot(): Mat4 {
    const proj = perspective(FOV, this.aspect, NEAR, FAR);
    const view = lookAt([0, 0, 0], this.forward(), [0, 1, 0]);
    return multiply(proj, view);
  }

  // ---- input ----
  beginDrag(): void {
    this.dragging = true;
    this.resetIdle();
    this.tween.active = false;
    this.zoomActive = false;
  }

  endDrag(): void {
    this.dragging = false;
  }

  orbit(dx: number, dy: number): void {
    this.velTheta = -dx * 0.005;
    this.velPhi = -dy * 0.005;
    this.theta += this.velTheta;
    this.phi = clamp(this.phi + this.velPhi, PHI_MIN, PHI_MAX);
    this.resetIdle();
    this.tween.active = false;
  }

  pan(dx: number, dy: number): void {
    const move = vadd(vscale(this.right(), -dx * this.dist * 0.0011), vscale(this.up(), dy * this.dist * 0.0011));
    let t = vadd(this.target, move);
    const len = Math.hypot(t[0], t[1], t[2]);
    if (len > TARGET_CLAMP) t = vscale(t, TARGET_CLAMP / len);
    this.target = t;
    this.resetIdle();
    this.tween.active = false;
    this.zoomActive = false;
  }

  /** Wheel zoom that sucks the point under the cursor toward the target (§6.3).
   *  nx, ny are normalized device coords in [-1, 1]. */
  zoomAt(deltaY: number, nx: number, ny: number): void {
    const zoomFactor = Math.exp(deltaY * 0.0022); // v1.1 §2: snappier wheel
    const tanF = Math.tan(FOV / 2);
    const fwd = this.forward();
    const rd = vnorm(
      vadd(vadd(fwd, vscale(this.right(), nx * this.aspect * tanF)), vscale(this.up(), ny * tanF))
    );
    const denom = rd[0] * fwd[0] + rd[1] * fwd[1] + rd[2] * fwd[2];
    const eye = this.eye();
    let p: Vec3 = this.target;
    if (Math.abs(denom) > 1e-4) {
      const t = this.dist / denom;
      p = vadd(eye, vscale(rd, t));
    }
    if (!this.zoomActive) {
      this.zoomDistTarget = this.dist;
      this.zoomTargetTarget = this.target;
      this.zoomDistVelocity = 0;
      this.zoomTargetVelocity = [0, 0, 0];
    }
    this.zoomDistTarget = clamp(this.zoomDistTarget * zoomFactor, DIST_MIN, DIST_MAX);
    this.zoomTargetTarget = vlerp(p, this.zoomTargetTarget, zoomFactor);
    this.zoomActive = true;
    this.resetIdle();
    this.tween.active = false;
  }

  /** Smoothly glide the target (and optionally distance) — keeps θ,φ (§6.4). */
  focus(pos: Vec3, dist: number, dur = 0.45): void {
    this.zoomActive = false;
    this.tween = {
      active: true,
      elapsed: 0,
      dur,
      fromT: this.target,
      toT: pos,
      fromDist: this.dist,
      toDist: clamp(dist, DIST_MIN, DIST_MAX),
    };
    this.resetIdle();
  }

  /** Set distance with zero smoothing — the zoom slider drags this (v1.1 §2). */
  setDistImmediate(d: number): void {
    this.dist = clamp(d, DIST_MIN, DIST_MAX);
    this.tween.active = false;
    this.zoomActive = false;
    this.resetIdle();
  }

  frameAll(): void {
    const halfVertical = FOV / 2;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * this.aspect);
    const limitingFov = Math.min(halfVertical, halfHorizontal);
    const fitDist = (this.frameRadius / Math.tan(limitingFov)) * 1.18;
    this.focus(this.frameCenter, clamp(fitDist, DIST_MIN, DIST_MAX), 0.6);
  }

  setFrameBounds(center: Vec3, radius: number): void {
    this.frameCenter = [...center];
    this.frameRadius = Math.max(1, radius);
  }

  resetIdle(): void {
    this.idleTime = 0;
  }

  update(dt: number): void {
    if (this.tween.active) {
      this.tween.elapsed += dt;
      const t = clamp(this.tween.elapsed / this.tween.dur, 0, 1);
      // Quintic smoothstep gives the focus glide a softer launch and landing.
      const e = t * t * t * (t * (t * 6 - 15) + 10);
      this.target = vlerp(this.tween.fromT, this.tween.toT, e);
      this.dist = this.tween.fromDist + (this.tween.toDist - this.tween.fromDist) * e;
      if (t >= 1) this.tween.active = false;
      return;
    }

    if (this.zoomActive) {
      const omega = 30; // v1.1 §2: near-immediate wheel response
      const decay = Math.exp(-omega * dt);
      const distY = this.dist - this.zoomDistTarget;
      const distJ = this.zoomDistVelocity + omega * distY;
      this.dist = clamp(this.zoomDistTarget + (distY + distJ * dt) * decay, DIST_MIN, DIST_MAX);
      this.zoomDistVelocity = (this.zoomDistVelocity - omega * distJ * dt) * decay;
      const nextVelocity: Vec3 = [0, 0, 0];
      const nextTarget: Vec3 = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        const y = this.target[i] - this.zoomTargetTarget[i];
        const j = this.zoomTargetVelocity[i] + omega * y;
        nextTarget[i] = this.zoomTargetTarget[i] + (y + j * dt) * decay;
        nextVelocity[i] = (this.zoomTargetVelocity[i] - omega * j * dt) * decay;
      }
      this.zoomTargetVelocity = nextVelocity;
      this.target = nextTarget;
      if (Math.abs(this.zoomDistTarget - this.dist) < 0.01 && Math.abs(this.zoomDistVelocity) < 0.01) {
        this.dist = this.zoomDistTarget;
        this.target = this.zoomTargetTarget;
        this.zoomActive = false;
      }
    }

    if (!this.dragging) {
      const f = dt * 60;
      this.theta += this.velTheta * f;
      this.phi = clamp(this.phi + this.velPhi * f, PHI_MIN, PHI_MAX);
      const decay = Math.exp(-4.0 * dt);
      this.velTheta *= decay;
      this.velPhi *= decay;
      if (Math.abs(this.velTheta) < 1e-4) this.velTheta = 0;
      if (Math.abs(this.velPhi) < 1e-4) this.velPhi = 0;
    }

    // Idle auto-orbit (§6.5): begins after 20s, eases in over 3s.
    this.idleTime += dt;
    if (this.driftEnabled && this.idleTime > 20) {
      const ramp = clamp((this.idleTime - 20) / 3, 0, 1);
      this.theta += 0.02 * ramp * dt;
    }
  }
}
