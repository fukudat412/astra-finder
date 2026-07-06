// Dev-only render harness: loads a static Galaxy JSON (produced by
// `cargo run --example scan_demo -- <dir> galaxy.dev.json`) and drives the real
// renderer + UI without Tauri. Used for screenshot verification.

import { toGalaxyData } from "./galaxy";
import { Renderer } from "./render/renderer";
import { pick } from "./render/picker";
import { Vec3 } from "./render/mat";
import { condensedSize, Expansion } from "./expansion";
import { Hud } from "./ui/hud";
import { Labels } from "./ui/labels";
import { Panel } from "./ui/panel";
import { Tree } from "./ui/tree";
import { ZoomCtl } from "./ui/zoomctl";
import { Minimap } from "./ui/minimap";

const $ = (id: string) => document.getElementById(id)!;
const canvas = $("stage") as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const camera = renderer.camera;
const labels = new Labels($("labels"));
const hud = new Hud({
  breadcrumb: $("breadcrumb"),
  legend: $("legend"),
  stats: $("stats"),
  help: $("help-text"),
  trunc: $("trunc-badge"),
});
const panel = new Panel($("panel"));
const tree = new Tree($("tree"));
const zoomCtl = new ZoomCtl($("zoomctl"), renderer.camera);
const minimap = new Minimap($("minimap") as HTMLCanvasElement, renderer.camera);

let frameCount = 0;
let fpsStarted = performance.now();
renderer.onFrame = (vp) => {
  labels.update(vp, canvas.clientWidth, canvas.clientHeight, camera.focalPx());
  zoomCtl.update();
  minimap.update();
  frameCount++;
  const elapsed = performance.now() - fpsStarted;
  if (elapsed >= 1000) {
    document.documentElement.dataset.fps = ((frameCount * 1000) / elapsed).toFixed(1);
    frameCount = 0;
    fpsStarted = performance.now();
  }
};

// Allow the screenshot script to force a camera pose via query params.
const q = new URLSearchParams(location.search);
if (q.has("theta")) camera.theta = parseFloat(q.get("theta")!);
if (q.has("phi")) camera.phi = parseFloat(q.get("phi")!);
if (q.has("dist")) camera.dist = parseFloat(q.get("dist")!);
camera.driftEnabled = false;
document.body.classList.add("tree-open"); // before first paint: no mid-slide screenshots

async function boot() {
  const raw = await fetch("./galaxy.dev.json").then((r) => r.json());
  const g = toGalaxyData(raw);
  renderer.setGalaxy(g);
  labels.setGalaxy(g);
  hud.setGalaxy(g);
  panel.setGalaxy(g);

  // v1.1 collapse model + navigation chrome, mirrored from main.ts.
  const anchorByNode = new Map<number, number>();
  for (let i = 0; i < g.anchors.count; i++) anchorByNode.set(g.anchors.node_id[i], i);
  const expansion = new Expansion(g);
  const pushVis = (): void => {
    renderer.setVisibility(expansion.starVis, expansion.lineVis, expansion.anchorVis);
    renderer.setHalos(expansion.halos());
    tree.refresh();
  };
  expansion.onChange = pushVis;
  const altSizes = new Float32Array(g.anchors.count);
  for (let i = 0; i < g.anchors.count; i++) {
    altSizes[i] = condensedSize(g.nodes[g.anchors.node_id[i]].bytes);
  }
  renderer.setAnchorAltSizes(altSizes);
  labels.visFn = (nodeId) => {
    const ai = anchorByNode.get(nodeId);
    return ai === undefined ? 1 : expansion.anchorVis[ai];
  };
  tree.setGalaxy(g, expansion);
  minimap.setGalaxy(g);
  hud.setFocus(0);
  if (q.get("expand") === "all") expansion.expandAll();
  pushVis();
  tree.onToggle = (id, on) => {
    expansion.setExpanded(id, on);
  };
  tree.onRowClick = (id) => {
    const c = g.nodes[id].cluster;
    if (c) camera.focus([c.x, c.y, c.z], Math.max(c.r * 4, 60), 0.01);
    hud.setFocus(id);
    tree.setFocus(id);
  };

  // Use the same bounds-aware framing path as the shipping app.
  if (!q.has("dist")) {
    camera.frameAll();
    if (!q.has("theta")) camera.theta = 0.9;
    if (!q.has("phi")) camera.phi = 1.1;
  }
  // ?settle=1: fast-forward camera tweens so single-frame screenshot captures
  // the settled pose instead of frame 1 of the 0.95s glide.
  if (q.has("settle")) for (let k = 0; k < 4; k++) camera.update(0.4);

  renderer.start();
  (window as unknown as { __ready: boolean }).__ready = true;

  const sel = q.get("select");
  if (sel != null) {
    const i = parseInt(sel, 10);
    expansion.expandAncestors(g.stars.node_id[i]); // may live in a collapsed dir
    const pos: Vec3 = [g.stars.position[i * 3], g.stars.position[i * 3 + 1], g.stars.position[i * 3 + 2]];
    renderer.selection = { kind: "star", index: i, pos, category: g.nodes[g.stars.node_id[i]].category };
    panel.show(g.stars.node_id[i]);
    camera.focus(pos, 150, 0.01);
  }

  const focused = q.get("focus");
  if (focused != null) {
    const i = parseInt(focused, 10);
    expansion.expandAncestors(g.stars.node_id[i]);
    const pos: Vec3 = [g.stars.position[i * 3], g.stars.position[i * 3 + 1], g.stars.position[i * 3 + 2]];
    camera.focus(pos, 220, 0.01);
  }

  const starPos = (i: number): Vec3 => [
    g.stars.position[i * 3],
    g.stars.position[i * 3 + 1],
    g.stars.position[i * 3 + 2],
  ];
  const anchorPos = (i: number): Vec3 => [
    g.anchors.position[i * 3],
    g.anchors.position[i * 3 + 1],
    g.anchors.position[i * 3 + 2],
  ];

  // Minimal interaction so selection/hover screenshots are possible.
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let moved = 0;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    moved = 0;
    camera.beginDrag();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    camera.orbit(dx, dy);
  });
  canvas.addEventListener("pointerup", (e) => {
    dragging = false;
    camera.endDrag();
    if (moved < 6) {
      const r = canvas.getBoundingClientRect();
      const p = pick(g, camera.viewProj(), e.clientX - r.left, e.clientY - r.top, canvas.clientWidth, canvas.clientHeight);
      if (p) {
        const pos = p.kind === "star" ? starPos(p.index) : anchorPos(p.index);
        renderer.selection = { kind: p.kind, index: p.index, pos, category: g.nodes[p.nodeId].category };
        panel.show(p.nodeId);
      }
    }
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const nx = (e.clientX / canvas.clientWidth) * 2 - 1;
      const ny = 1 - (e.clientY / canvas.clientHeight) * 2;
      camera.zoomAt(e.deltaY, nx, ny);
    },
    { passive: false }
  );

  // Expose a helper so the screenshot tool can select a star programmatically.
  (window as unknown as { selectStar: (i: number) => void }).selectStar = (i: number) => {
    renderer.selection = { kind: "star", index: i, pos: starPos(i), category: g.nodes[g.stars.node_id[i]].category };
    panel.show(g.stars.node_id[i]);
    camera.focus(starPos(i), 220, 0.01);
  };
}

boot();
