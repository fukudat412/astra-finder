// App entry: state machine (IDLE→SCANNING→READY), IPC/scan flow, camera input,
// picking, selection/hover, focus, and all UI wiring (DESIGN §9).

import { GalaxyData, humanBytes, midEllipsis, nodePath } from "./galaxy";
import {
  cancelScan,
  defaultScanOptions,
  onScanProgress,
  openPath,
  pickFolder,
  revealInFinder,
  scanGalaxy,
  ScanProgress,
} from "./ipc";
import { Renderer } from "./render/renderer";
import { pick, PickResult } from "./render/picker";
import { Vec3 } from "./render/mat";
import { condensedSize, Expansion } from "./expansion";
import { Tree } from "./ui/tree";
import { ZoomCtl } from "./ui/zoomctl";
import { Minimap } from "./ui/minimap";
import {
  AppMode,
  loadLastRoot,
  loadSettings,
  saveLastRoot,
  saveSettings,
} from "./state";
import { Hud } from "./ui/hud";
import { Labels } from "./ui/labels";
import { Panel } from "./ui/panel";
import { Search } from "./ui/search";
import { SettingsPanel } from "./ui/settings";

const $ = (id: string) => document.getElementById(id)!;

const canvas = $("stage") as HTMLCanvasElement;
const tooltipEl = $("tooltip");
const cardWrap = $("card-wrap");
const cardEl = $("card");
const toastEl = $("toast");

let renderer: Renderer;
try {
  renderer = new Renderer(canvas);
} catch (e) {
  cardWrap.style.display = "flex";
  cardEl.innerHTML = `<div class="card-icon">✦</div><div class="card-copy">WebGL2 が利用できません。</div><div class="card-sub">${String(
    e
  )}</div>`;
  throw e;
}

const camera = renderer.camera;
const settingsState = loadSettings();

const labels = new Labels($("labels"));
const hud = new Hud({
  breadcrumb: $("breadcrumb"),
  legend: $("legend"),
  stats: $("stats"),
  help: $("help-text"),
  trunc: $("trunc-badge"),
});
const panel = new Panel($("panel"));
const search = new Search($("search") as HTMLInputElement, $("search-count"));
const settingsPanel = new SettingsPanel($("settings"), settingsState);
const tree = new Tree($("tree"));
const zoomCtl = new ZoomCtl($("zoomctl"), renderer.camera);
const minimapEl = $("minimap") as HTMLCanvasElement;
const minimap = new Minimap(minimapEl, renderer.camera);

let galaxy: GalaxyData | null = null;
let mode: AppMode = "idle";
let currentRoot: string | null = null;
let starByNode = new Map<number, number>();
let anchorByNode = new Map<number, number>();
let expansion: Expansion | null = null;
let focusDirId = 0;

// One running expand/collapse spring (v1.1 §2). Last action wins.
interface RunningAnim {
  dirId: number;
  mode: "expand" | "collapse";
  t: number;
  vel: number;
}
let runningAnim: RunningAnim | null = null;

// ---- settings application --------------------------------------------------
function applySettings(): void {
  renderer.showLines = settingsState.showLines;
  renderer.qualityLow = settingsState.qualityLow;
  labels.visible = settingsState.showLabels;
  camera.driftEnabled = settingsState.drift;
  minimap.visible = settingsState.showMinimap;
  minimapEl.classList.toggle("hidden", !settingsState.showMinimap || mode !== "ready");
  saveSettings(settingsState);
  renderer.resize();
}
applySettings();

// ---- per-frame DOM overlays ------------------------------------------------
renderer.onFrame = (vp) => {
  labels.update(vp, canvas.clientWidth, canvas.clientHeight, camera.focalPx());
  zoomCtl.update();
  if (mode === "ready") minimap.update();
  stepAnim();
};

// Critically damped spring driving the expand/collapse animation (v1.1 §2).
let animPrev = performance.now();
function stepAnim(): void {
  const now = performance.now();
  const dt = Math.min((now - animPrev) / 1000, 0.05);
  animPrev = now;
  if (!runningAnim || !galaxy || !expansion) return;
  const a = runningAnim;
  const target = a.mode === "expand" ? 1 : 0;
  const omega = a.mode === "expand" ? 16 : 23; // ≈350ms out, ≈250ms back
  const y = a.t - target;
  const j = a.vel + omega * y;
  const decay = Math.exp(-omega * dt);
  a.t = target + (y + j * dt) * decay;
  a.vel = (a.vel - omega * j * dt) * decay;

  const done = Math.abs(a.t - target) < 0.01 && Math.abs(a.vel) < 0.05;
  if (done) {
    if (a.mode === "collapse") expansion.setExpanded(a.dirId, false);
    runningAnim = null;
    renderer.anim = null;
    return;
  }
  const node = galaxy.nodes[a.dirId];
  if (!node.star_range || !node.line_range || !node.anchor_range || !node.cluster) {
    runningAnim = null;
    renderer.anim = null;
    return;
  }
  renderer.anim = {
    starRange: [node.star_range[0], node.star_range[1]],
    lineRange: [node.line_range[0], node.line_range[1]],
    // Skip the dir's own anchor: it *is* the condensed star and must not fade.
    anchorRange: [node.anchor_range[0] + 1, node.anchor_range[1]],
    origin: [node.cluster.x, node.cluster.y, node.cluster.z],
    t: Math.max(0, Math.min(1, a.t)),
  };
}

function startExpand(dirId: number): void {
  if (!expansion) return;
  expansion.setExpanded(dirId, true); // children become visible, then bloom out
  runningAnim = { dirId, mode: "expand", t: 0.001, vel: 0 };
}

function startCollapse(dirId: number): void {
  if (!expansion || dirId === 0) return;
  runningAnim = { dirId, mode: "collapse", t: 1, vel: 0 }; // vis flips at the end
}
renderer.start();

// ---- geometry helpers ------------------------------------------------------
function starPos(i: number): Vec3 {
  const p = galaxy!.stars.position;
  return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
}
function anchorPos(i: number): Vec3 {
  const p = galaxy!.anchors.position;
  return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
}

// ---- selection / focus -----------------------------------------------------
function selectPick(p: PickResult): void {
  if (!galaxy) return;
  const node = galaxy.nodes[p.nodeId];
  const pos = p.kind === "star" ? starPos(p.index) : anchorPos(p.index);
  renderer.selection = { kind: p.kind, index: p.index, pos, category: node.category };
  panel.show(p.nodeId); // single click selects only (v1.1 §1) — no camera motion
}

function deselect(): void {
  renderer.selection = null;
  panel.hide();
}

/** Update the current-location trio: breadcrumb, tree highlight, focus ring. */
function setFocusDir(nodeId: number): void {
  if (!galaxy) return;
  focusDirId = nodeId;
  hud.setFocus(nodeId);
  tree.setFocus(nodeId);
  const c = galaxy.nodes[nodeId].cluster;
  renderer.focusRing = nodeId !== 0 && c ? { pos: [c.x, c.y, c.z], r: c.r } : null;
}

function fitDir(nodeId: number): void {
  if (!galaxy) return;
  const c = galaxy.nodes[nodeId].cluster;
  if (c) camera.focus([c.x, c.y, c.z], Math.max(c.r * 4, 60), 0.45);
  else camera.frameAll();
}

function focusNode(nodeId: number): void {
  if (!galaxy || !expansion) return;
  const node = galaxy.nodes[nodeId];
  if (node.kind === 1 && node.cluster) {
    expansion.expandAncestors(nodeId);
    setFocusDir(nodeId);
    fitDir(nodeId);
  } else {
    expansion.expandAncestors(nodeId);
    const si = starByNode.get(nodeId);
    if (si !== undefined) camera.focus(starPos(si), 60, 0.45);
    if (node.parent != null) setFocusDir(node.parent);
  }
}

function focusStarIndex(i: number): void {
  if (!galaxy || !expansion) return;
  const nodeId = galaxy.stars.node_id[i];
  const node = galaxy.nodes[nodeId];
  expansion.expandAncestors(nodeId); // search jumps may land in collapsed dirs
  renderer.selection = { kind: "star", index: i, pos: starPos(i), category: node.category };
  panel.show(nodeId);
  camera.focus(starPos(i), 60, 0.45);
  if (node.parent != null) setFocusDir(node.parent);
}

/** Breadcrumb / tree navigation: fold the branch below the target, then fit. */
function navigateTo(nodeId: number): void {
  if (!galaxy || !expansion) return;
  // Collapse every expanded dir strictly between the old focus and the target.
  let cur: number | null = focusDirId;
  const toCollapse: number[] = [];
  while (cur != null && cur !== nodeId) {
    toCollapse.push(cur);
    cur = galaxy.nodes[cur].parent;
  }
  if (cur === nodeId) {
    for (const d of toCollapse) expansion.expanded[d] = 0;
    if (toCollapse.length > 0) expansion.recompute();
  } else {
    expansion.expandAncestors(nodeId);
  }
  setFocusDir(nodeId);
  fitDir(nodeId);
}

/** Backspace / empty double-click: fold the current dir, step up (v1.1 §1). */
function goUpOneLevel(): void {
  if (!galaxy || !expansion) return;
  if (focusDirId === 0) {
    camera.frameAll();
    return;
  }
  const parent = galaxy.nodes[focusDirId].parent ?? 0;
  startCollapse(focusDirId);
  setFocusDir(parent);
  fitDir(parent);
}

// ---- scan flow -------------------------------------------------------------
async function beginScan(path: string): Promise<void> {
  mode = "scanning";
  renderScanCard(null);
  cardWrap.style.display = "flex";
  const opts = defaultScanOptions(settingsState.includeHidden);
  try {
    const g = await scanGalaxy(path, opts);
    onGalaxyReady(g, path);
  } catch (e) {
    const msg = String(e);
    mode = galaxy ? "ready" : "idle";
    cardWrap.style.display = mode === "idle" ? "flex" : "none";
    if (mode === "idle") renderIdleCard();
    showToast(msg.includes("cancelled") ? "スキャンを中止しました" : msg);
  }
}

function onGalaxyReady(g: GalaxyData, path: string): void {
  galaxy = g;
  currentRoot = path;
  starByNode = new Map();
  anchorByNode = new Map();
  for (let i = 0; i < g.stars.count; i++) starByNode.set(g.stars.node_id[i], i);
  for (let i = 0; i < g.anchors.count; i++) anchorByNode.set(g.anchors.node_id[i], i);

  renderer.setGalaxy(g);
  labels.setGalaxy(g);
  hud.setGalaxy(g);
  panel.setGalaxy(g);
  search.setGalaxy(g);

  // Collapse model (v1.1 §1): initial state depth ≤ 1 expanded.
  runningAnim = null;
  expansion = new Expansion(g);
  expansion.onChange = () => {
    if (!expansion) return;
    renderer.setVisibility(expansion.starVis, expansion.lineVis, expansion.anchorVis);
    renderer.setHalos(expansion.halos());
    tree.refresh();
  };
  const altSizes = new Float32Array(g.anchors.count);
  for (let i = 0; i < g.anchors.count; i++) {
    altSizes[i] = condensedSize(g.nodes[g.anchors.node_id[i]].bytes);
  }
  renderer.setAnchorAltSizes(altSizes);
  renderer.setVisibility(expansion.starVis, expansion.lineVis, expansion.anchorVis);
  renderer.setHalos(expansion.halos());
  labels.visFn = (nodeId) => {
    const ai = anchorByNode.get(nodeId);
    return ai === undefined || !expansion ? 1 : expansion.anchorVis[ai];
  };
  tree.setGalaxy(g, expansion);
  minimap.setGalaxy(g);
  document.body.classList.add("tree-open");
  $("zoomctl").classList.remove("hidden");
  minimapEl.classList.toggle("hidden", !settingsState.showMinimap);
  setFocusDir(0);

  saveLastRoot(path);
  mode = "ready";
  cardWrap.style.display = "none";
  camera.frameAll();
}

onScanProgress((p: ScanProgress) => {
  if (mode === "scanning") renderScanCard(p);
});

// ---- center card (empty / scanning) ---------------------------------------
function renderIdleCard(): void {
  const last = loadLastRoot();
  let html = `<div class="card-icon">✦</div>
    <div class="card-copy">フォルダを選んで、あなたのディスクを星空に。</div>
    <button class="pill-btn wide" id="card-open">フォルダを選択…</button>`;
  if (last) {
    html += `<button class="ghost-btn" id="card-rescan">前回: ${midEllipsis(last, 18)} を再スキャン</button>`;
  }
  cardEl.innerHTML = html;
  cardEl.querySelector("#card-open")?.addEventListener("click", () => chooseFolder());
  cardEl.querySelector("#card-rescan")?.addEventListener("click", () => last && beginScan(last));
}

function renderScanCard(p: ScanProgress | null): void {
  const files = p ? p.files_seen.toLocaleString() : "0";
  const cur = p?.current_path ? midEllipsis(p.current_path, 22) : "…";
  const phase = p?.phase === "layout" ? "星座を配置中" : "スキャン中";
  const pct = p ? Math.min(100, (p.files_seen / 150000) * 100) : 4;
  cardEl.innerHTML = `
    <div class="card-icon spin">✦</div>
    <div class="card-copy">${phase}</div>
    <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
    <div class="scan-count">${files} files</div>
    <div class="scan-path">${cur}</div>
    <button class="ghost-btn" id="card-cancel">キャンセル</button>`;
  cardEl.querySelector("#card-cancel")?.addEventListener("click", () => cancelScan());
}

async function chooseFolder(): Promise<void> {
  const path = await pickFolder();
  if (path) beginScan(path);
}

// ---- toast -----------------------------------------------------------------
let toastTimer = 0;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 3200);
}

// ---- UI wiring -------------------------------------------------------------
$("btn-open").addEventListener("click", () => chooseFolder());
$("btn-settings").addEventListener("click", (e) => {
  e.stopPropagation();
  settingsPanel.toggle();
});
document.addEventListener("click", (e) => {
  if (settingsPanel.isOpen && !$("settings").contains(e.target as Node) && e.target !== $("btn-settings")) {
    settingsPanel.close();
  }
});

hud.onCrumbClick = (nodeId) => navigateTo(nodeId);
hud.onLegendHover = (cat) => {
  renderer.filterCategory = cat ?? -1;
};

tree.onRowClick = (nodeId) => {
  navigateTo(nodeId);
};
tree.onToggle = (nodeId, expand) => {
  if (expand) startExpand(nodeId);
  else startCollapse(nodeId);
  setFocusDir(nodeId);
};

minimap.onJump = (x, z) => {
  camera.focus([x, 0, z], camera.dist, 0.45);
};

$("btn-tree").addEventListener("click", () => {
  document.body.classList.toggle("tree-open");
});

labels.onLabelClick = (nodeId) => {
  focusNode(nodeId);
  selectPick({ kind: "anchor", index: anchorByNode.get(nodeId) ?? 0, nodeId });
};

panel.onReveal = (path) => revealInFinder(path).catch((e) => showToast(String(e)));
panel.onOpen = (path) => openPath(path).catch((e) => showToast(String(e)));
panel.onFocusNode = (nodeId) => focusNode(nodeId);
panel.onClose = () => deselect();

search.onFilter = (flags, active) => {
  renderer.searchActive = active;
  if (flags) renderer.setStarFlags(flags);
  else if (galaxy) renderer.setStarFlags(new Uint8Array(galaxy.stars.count));
};
search.onFocusStar = (i) => focusStarIndex(i);

settingsPanel.onChange = () => applySettings();
settingsPanel.onRescan = () => {
  if (currentRoot) beginScan(currentRoot);
};

// ---- pointer + keyboard interaction ---------------------------------------
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

let dragging = false;
let panMode = false;
let lastX = 0;
let lastY = 0;
let moved = 0;

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  dragging = true;
  panMode = e.button === 2 || e.shiftKey;
  lastX = e.clientX;
  lastY = e.clientY;
  moved = 0;
  if (!panMode) camera.beginDrag();
  settingsPanel.close();
});

canvas.addEventListener("pointermove", (e) => {
  if (dragging) {
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (panMode) camera.pan(dx, dy);
    else camera.orbit(dx, dy);
  } else {
    scheduleHover(e.clientX, e.clientY);
  }
  if (e.clientY > canvas.clientHeight - 40) hud.showHelp();
});

canvas.addEventListener("pointerup", (e) => {
  const wasClick = dragging && moved < 6;
  dragging = false;
  camera.endDrag();
  if (wasClick) handleClick(e.clientX, e.clientY);
});

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / canvas.clientWidth) * 2 - 1;
    const ny = 1 - ((e.clientY - rect.top) / canvas.clientHeight) * 2;
    camera.zoomAt(e.ctrlKey ? e.deltaY * 1.5 : e.deltaY, nx, ny); // pinch ×1.5 (v1.1 §2)
  },
  { passive: false }
);

canvas.addEventListener("dblclick", (e) => {
  if (!galaxy || !expansion) return;
  const p = pickAt(e.clientX, e.clientY);
  if (!p) {
    goUpOneLevel(); // empty double-click = one level up (v1.1 §1)
    return;
  }
  const node = galaxy.nodes[p.nodeId];
  if (node.kind === 1) {
    if (!expansion.isExpanded(p.nodeId)) {
      startExpand(p.nodeId);
      setFocusDir(p.nodeId);
      fitDir(p.nodeId);
    } else {
      const parent = node.parent ?? 0;
      startCollapse(p.nodeId);
      setFocusDir(parent);
      fitDir(parent);
    }
  } else {
    // Files keep the v1.0 affordance: reveal in Finder.
    const path = nodePath(galaxy.nodes, p.nodeId);
    revealInFinder(path).catch((err) => showToast(String(err)));
  }
});

function handleClick(mx: number, my: number): void {
  if (!galaxy) return;
  const p = pickAt(mx, my);
  if (p) selectPick(p);
  else deselect();
}

function pickAt(mx: number, my: number): PickResult | null {
  if (!galaxy) return null;
  const rect = canvas.getBoundingClientRect();
  return pick(
    galaxy,
    camera.viewProj(),
    mx - rect.left,
    my - rect.top,
    canvas.clientWidth,
    canvas.clientHeight,
    expansion ? { stars: expansion.starVis, anchors: expansion.anchorVis } : undefined
  );
}

// ---- hover (throttled to rAF) ---------------------------------------------
let hoverScheduled = false;
let hoverMX = 0;
let hoverMY = 0;
let hoverTarget: PickResult | null = null;
let tooltipTimer = 0;

function scheduleHover(mx: number, my: number): void {
  hoverMX = mx;
  hoverMY = my;
  if (hoverScheduled) return;
  hoverScheduled = true;
  requestAnimationFrame(() => {
    hoverScheduled = false;
    doHover();
  });
}

function doHover(): void {
  if (!galaxy) return;
  const p = pickAt(hoverMX, hoverMY);
  renderer.hoverStar = p && p.kind === "star" ? p.index : -1;
  renderer.hoverAnchor = p && p.kind === "anchor" ? p.index : -1;
  canvas.style.cursor = p ? "pointer" : "default";

  const changed = (p?.nodeId ?? -1) !== (hoverTarget?.nodeId ?? -1);
  hoverTarget = p;
  if (changed) {
    if (tooltipTimer) clearTimeout(tooltipTimer);
    if (p) {
      tooltipTimer = window.setTimeout(() => showTooltip(p), 250);
    } else {
      tooltipEl.classList.add("hidden");
    }
  }
  if (!tooltipEl.classList.contains("hidden")) positionTooltip();
}

function showTooltip(p: PickResult): void {
  if (!galaxy) return;
  const node = galaxy.nodes[p.nodeId];
  if (p.kind === "anchor") {
    tooltipEl.innerHTML = `<b>${esc(node.name)}</b><span>${(node.file_count ?? 0).toLocaleString()} files</span>`;
  } else {
    tooltipEl.innerHTML = `<b>${esc(node.name)}</b><span>${humanBytes(node.bytes)}</span>`;
  }
  tooltipEl.classList.remove("hidden");
  positionTooltip();
}

function positionTooltip(): void {
  tooltipEl.style.transform = `translate(${hoverMX + 14}px, ${hoverMY + 14}px)`;
}

function esc(s: string): string {
  return s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
}

// ---- keyboard --------------------------------------------------------------
window.addEventListener("keydown", (e) => {
  const typing = document.activeElement instanceof HTMLInputElement;
  if (e.key === "/" && !typing) {
    e.preventDefault();
    search.focusInput();
  } else if ((e.key === "f" || e.key === "F") && !typing) {
    camera.frameAll();
  } else if (e.key === "Backspace" && !typing) {
    e.preventDefault();
    goUpOneLevel();
  } else if (e.key === "1" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    document.body.classList.toggle("tree-open");
  } else if (e.key === "+" && !typing) {
    camera.setDistImmediate(camera.dist * 0.7);
  } else if (e.key === "-" && !typing) {
    camera.setDistImmediate(camera.dist * 1.43);
  } else if (e.key === "Escape") {
    if (renderer.selection) deselect();
  }
});

// ---- resize ----------------------------------------------------------------
const ro = new ResizeObserver(() => renderer.resize());
ro.observe(canvas);
window.addEventListener("resize", () => renderer.resize());

// ---- boot ------------------------------------------------------------------
cardWrap.style.display = "flex";
renderIdleCard();
