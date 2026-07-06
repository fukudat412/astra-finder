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

  onRootClick?: () => void;
  onLegendHover?: (cat: number | null) => void;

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
    // Breadcrumb from the root path.
    this.breadcrumb.innerHTML = "";
    const home = "/Users/";
    let display = g.meta.root_path;
    if (display.startsWith(home)) {
      const rest = display.slice(home.length).split("/").slice(1).join("/");
      display = "~/" + rest;
    }
    const segs = display.split("/").filter((s) => s.length > 0);
    segs.forEach((seg, i) => {
      const el = document.createElement("span");
      el.className = "crumb";
      el.textContent = seg;
      if (i === segs.length - 1) {
        el.classList.add("crumb-root");
        el.addEventListener("click", () => this.onRootClick?.());
      }
      this.breadcrumb.appendChild(el);
      if (i < segs.length - 1) {
        const sep = document.createElement("span");
        sep.className = "crumb-sep";
        sep.textContent = "▸";
        this.breadcrumb.appendChild(sep);
      }
    });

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

  /** Show help, then fade after 10s (DESIGN §5). */
  showHelp(): void {
    this.help.style.opacity = "1";
    if (this.helpTimer) clearTimeout(this.helpTimer);
    this.helpTimer = window.setTimeout(() => {
      this.help.style.opacity = "0";
    }, 10_000);
  }
}
