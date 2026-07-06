// Top/bottom HUD chrome (DESIGN §5): breadcrumb, category legend, stats,
// auto-fading help, truncated badge.

import { CATEGORY_HEX, CATEGORY_NAMES } from "../constants";
import { GalaxyData, humanBytes } from "../galaxy";

export class Hud {
  private breadcrumb: HTMLElement;
  private legend: HTMLElement;
  private stats: HTMLElement;
  private help: HTMLElement;
  private trunc: HTMLElement;
  private helpTimer = 0;

  onLegendHover?: (cat: number | null) => void;
  /** Live breadcrumb (v1.1 §3): click any ancestor segment to navigate to it. */
  onCrumbClick?: (nodeId: number) => void;
  private galaxy: GalaxyData | null = null;

  constructor(refs: {
    breadcrumb: HTMLElement;
    legend: HTMLElement;
    stats: HTMLElement;
    help: HTMLElement;
    trunc: HTMLElement;
  }) {
    this.breadcrumb = refs.breadcrumb;
    this.legend = refs.legend;
    this.stats = refs.stats;
    this.help = refs.help;
    this.trunc = refs.trunc;
    this.buildLegend();
  }

  private buildLegend(): void {
    this.legend.innerHTML = "";
    for (let i = 0; i < CATEGORY_NAMES.length; i++) {
      const item = document.createElement("span");
      item.className = "legend-item";
      const dot = document.createElement("span");
      dot.className = "legend-dot";
      dot.style.background = CATEGORY_HEX[i];
      const label = document.createElement("span");
      label.textContent = CATEGORY_NAMES[i];
      item.append(dot, label);
      item.addEventListener("mouseenter", () => this.onLegendHover?.(i));
      item.addEventListener("mouseleave", () => this.onLegendHover?.(null));
      this.legend.appendChild(item);
    }
  }

  setGalaxy(g: GalaxyData): void {
    this.galaxy = g;
    this.setFocus(0);

    this.stats.textContent = `${g.meta.file_count.toLocaleString()} stars · ${humanBytes(g.meta.total_bytes)}`;
    if (g.meta.truncated) {
      const depthLimited = g.nodes.some((node) => node.truncated === true);
      const fileLimited = g.meta.file_count >= 150_000;
      this.trunc.textContent = depthLimited && fileLimited
        ? "⚠ 一部のみ表示（深い階層・150,000ファイル上限）"
        : depthLimited
          ? "⚠ 深い階層は集約表示"
          : "⚠ 一部のみ表示（150,000ファイル上限）";
      this.trunc.classList.remove("hidden");
    } else {
      this.trunc.classList.add("hidden");
    }
    this.showHelp();
  }

  /** Rebuild the breadcrumb for the currently-focused dir (v1.1 §3). */
  setFocus(focusId: number): void {
    const g = this.galaxy;
    if (!g) return;
    this.breadcrumb.innerHTML = "";

    // Dim, non-navigable prefix: the path above the scan root.
    const home = "/Users/";
    let prefix = g.meta.root_path;
    if (prefix.startsWith(home)) {
      const rest = prefix.slice(home.length).split("/").slice(1).join("/");
      prefix = "~/" + rest;
    }
    const prefixSegs = prefix.split("/").filter((s) => s.length > 0);
    prefixSegs.pop(); // the scan root itself becomes the first node segment

    // Node chain: scan root (id 0) → … → focus dir.
    const chain: number[] = [];
    let cur: number | null = focusId;
    while (cur != null) {
      chain.unshift(cur);
      cur = g.nodes[cur].parent;
    }

    const addSep = (): void => {
      const sep = document.createElement("span");
      sep.className = "crumb-sep";
      sep.textContent = "▸";
      this.breadcrumb.appendChild(sep);
    };

    prefixSegs.forEach((seg) => {
      const el = document.createElement("span");
      el.className = "crumb crumb-dim";
      el.textContent = seg;
      this.breadcrumb.appendChild(el);
      addSep();
    });

    chain.forEach((id, i) => {
      const el = document.createElement("span");
      el.className = "crumb crumb-nav";
      el.textContent = g.nodes[id].name;
      if (i === chain.length - 1) el.classList.add("crumb-current");
      el.addEventListener("click", () => this.onCrumbClick?.(id));
      this.breadcrumb.appendChild(el);
      if (i < chain.length - 1) addSep();
    });
  }

  /** Show help, then fade after 10s (DESIGN §5). */
  showHelp(): void {
    this.help.style.opacity = "1";
    if (this.helpTimer) clearTimeout(this.helpTimer);
    this.helpTimer = window.setTimeout(() => {
      this.help.style.opacity = "0";
    }, 10_000);
  }
}
