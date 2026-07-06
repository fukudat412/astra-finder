// Right-side info panel for the selected file/folder (DESIGN §7.4).

import { CATEGORY_HEX, CATEGORY_NAMES } from "../constants";
import { GalaxyData, humanBytes, midEllipsis, nodePath } from "../galaxy";

function fmtDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export class Panel {
  private el: HTMLElement;
  private g: GalaxyData | null = null;
  private childrenMap = new Map<number, number[]>();
  currentNode = -1;

  onReveal?: (path: string) => void;
  onOpen?: (path: string) => void;
  onFocusNode?: (nodeId: number) => void;
  onClose?: () => void;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  setGalaxy(g: GalaxyData): void {
    this.g = g;
    this.childrenMap.clear();
    for (const n of g.nodes) {
      if (n.parent != null) {
        const arr = this.childrenMap.get(n.parent);
        if (arr) arr.push(n.id);
        else this.childrenMap.set(n.parent, [n.id]);
      }
    }
    this.hide();
  }

  private topFiles(dirId: number, limit: number): { id: number; name: string; bytes: number }[] {
    const out: { id: number; name: string; bytes: number }[] = [];
    const stack = [dirId];
    const g = this.g!;
    while (stack.length) {
      const cur = stack.pop()!;
      const kids = this.childrenMap.get(cur);
      if (!kids) continue;
      for (const k of kids) {
        const node = g.nodes[k];
        if (node.kind === 0) out.push({ id: k, name: node.name, bytes: node.bytes });
        else stack.push(k);
      }
    }
    out.sort((a, b) => b.bytes - a.bytes);
    return out.slice(0, limit);
  }

  show(nodeId: number): void {
    if (!this.g) return;
    const node = this.g.nodes[nodeId];
    if (!node) return;
    this.currentNode = nodeId;
    const color = CATEGORY_HEX[node.category] ?? CATEGORY_HEX[9];
    const path = nodePath(this.g.nodes, nodeId);

    let html = `
      <button class="panel-close" data-act="close">×</button>
      <div class="panel-head">
        <span class="cat-dot" style="background:${color}"></span>
        <span class="panel-title">${escapeHtml(node.name)}</span>
      </div>
      <div class="panel-path" data-act="copy" title="クリックでパスをコピー">${escapeHtml(midEllipsis(path))}</div>
      <div class="panel-rows">
        <div class="prow"><span>サイズ</span><b>${humanBytes(node.bytes)}</b></div>
        <div class="prow"><span>更新</span><b>${fmtDate(node.modified)}</b></div>
        <div class="prow"><span>種類</span><b>${node.kind === 1 ? "フォルダ" : CATEGORY_NAMES[node.category]}</b></div>`;

    if (node.kind === 1) {
      html += `
        <div class="prow"><span>ファイル</span><b>${(node.file_count ?? 0).toLocaleString()}</b></div>
        <div class="prow"><span>サブフォルダ</span><b>${(node.dir_count ?? 0).toLocaleString()}</b></div>`;
    }
    html += `</div>`;

    if (node.kind === 1) {
      const top = this.topFiles(nodeId, 5);
      if (top.length) {
        html += `<div class="panel-sub">大きいファイル</div><div class="top-list">`;
        for (const t of top) {
          html += `<div class="top-item" data-focus="${t.id}"><span>${escapeHtml(t.name)}</span><b>${humanBytes(
            t.bytes
          )}</b></div>`;
        }
        html += `</div>`;
      }
    }

    html += `<div class="panel-actions">`;
    html += `<button class="pill-btn small" data-act="reveal">Finderで表示</button>`;
    if (node.kind === 0) {
      html += `<button class="pill-btn small" data-act="open">開く</button>`;
    } else {
      html += `<button class="pill-btn small" data-act="focus">この星座へフォーカス</button>`;
    }
    html += `</div>`;

    this.el.innerHTML = html;
    this.el.classList.add("open");
    this.wire(path, nodeId);
  }

  private wire(path: string, nodeId: number): void {
    const q = (sel: string) => this.el.querySelector(sel) as HTMLElement | null;
    q('[data-act="close"]')?.addEventListener("click", () => {
      this.hide();
      this.onClose?.();
    });
    q('[data-act="copy"]')?.addEventListener("click", () => {
      navigator.clipboard?.writeText(path).catch(() => {});
    });
    q('[data-act="reveal"]')?.addEventListener("click", () => this.onReveal?.(path));
    q('[data-act="open"]')?.addEventListener("click", () => this.onOpen?.(path));
    q('[data-act="focus"]')?.addEventListener("click", () => this.onFocusNode?.(nodeId));
    this.el.querySelectorAll(".top-item").forEach((it) => {
      it.addEventListener("click", () => {
        const id = parseInt((it as HTMLElement).dataset.focus!, 10);
        this.onFocusNode?.(id);
      });
    });
  }

  hide(): void {
    this.el.classList.remove("open");
    this.currentNode = -1;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}
