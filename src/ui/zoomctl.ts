// Right-edge zoom slider (v1.1 §2): direct, tween-free dist control.
// Thumb position = normalized log(dist); top = close, bottom = far.

import { Camera } from "../render/camera";
import { clamp } from "../render/mat";

const DIST_MIN = 30;
const DIST_MAX = 5000;
const LOG_MIN = Math.log(DIST_MIN);
const LOG_SPAN = Math.log(DIST_MAX) - LOG_MIN;

export class ZoomCtl {
  private track: HTMLElement;
  private thumb: HTMLElement;
  private dragging = false;

  constructor(root: HTMLElement, private camera: Camera) {
    root.innerHTML = `
      <button class="zoom-btn" data-dir="in" title="ズームイン">＋</button>
      <div class="zoom-track"><div class="zoom-thumb"></div></div>
      <button class="zoom-btn" data-dir="out" title="ズームアウト">−</button>`;
    this.track = root.querySelector(".zoom-track")!;
    this.thumb = root.querySelector(".zoom-thumb")!;

    root.querySelectorAll<HTMLButtonElement>(".zoom-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const f = b.dataset.dir === "in" ? 0.7 : 1.43;
        camera.setDistImmediate(camera.dist * f);
      });
    });

    const apply = (clientY: number): void => {
      const r = this.track.getBoundingClientRect();
      const t = clamp((clientY - r.top) / r.height, 0, 1);
      camera.setDistImmediate(Math.exp(LOG_MIN + t * LOG_SPAN));
    };
    this.track.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.track.setPointerCapture(e.pointerId);
      apply(e.clientY);
    });
    this.track.addEventListener("pointermove", (e) => {
      if (this.dragging) apply(e.clientY);
    });
    this.track.addEventListener("pointerup", () => {
      this.dragging = false;
    });
  }

  /** Called each frame: reflect the camera without fighting an active drag. */
  update(): void {
    const t = clamp((Math.log(this.camera.dist) - LOG_MIN) / LOG_SPAN, 0, 1);
    this.thumb.style.top = `${t * 100}%`;
  }
}
