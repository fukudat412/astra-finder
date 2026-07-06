// Settings popover (DESIGN §7.6): render toggles + a category legend.

import { CATEGORY_HEX, CATEGORY_NAMES } from "../constants";
import { Settings } from "../state";

interface Toggle {
  key: keyof Settings;
  label: string;
  rescanHint?: boolean;
}

const TOGGLES: Toggle[] = [
  { key: "showLines", label: "星座ライン" },
  { key: "showLabels", label: "ラベル" },
  { key: "drift", label: "自動ドリフト" },
  { key: "includeHidden", label: "隠しファイル", rescanHint: true },
  { key: "qualityLow", label: "品質 Low（軽量）" },
  { key: "showMinimap", label: "ミニマップ" },
];

export class SettingsPanel {
  private el: HTMLElement;
  private settings: Settings;
  onChange?: (s: Settings) => void;
  onRescan?: () => void;

  constructor(el: HTMLElement, settings: Settings) {
    this.el = el;
    this.settings = settings;
    this.build();
  }

  private build(): void {
    this.el.innerHTML = "";
    const title = document.createElement("div");
    title.className = "settings-title";
    title.textContent = "設定";
    this.el.appendChild(title);

    for (const t of TOGGLES) {
      const row = document.createElement("label");
      row.className = "settings-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = this.settings[t.key];
      const span = document.createElement("span");
      span.textContent = t.label;
      row.append(cb, span);
      this.el.appendChild(row);

      let hint: HTMLElement | null = null;
      if (t.rescanHint) {
        hint = document.createElement("div");
        hint.className = "settings-hint hidden";
        hint.innerHTML = `再スキャンが必要です <button class="pill-btn small" data-rescan>再スキャン</button>`;
        this.el.appendChild(hint);
      }

      cb.addEventListener("change", () => {
        (this.settings[t.key] as boolean) = cb.checked;
        this.onChange?.(this.settings);
        if (hint) {
          hint.classList.remove("hidden");
          hint.querySelector("[data-rescan]")?.addEventListener("click", () => this.onRescan?.(), {
            once: true,
          });
        }
      });
    }

    // Category legend.
    const legendTitle = document.createElement("div");
    legendTitle.className = "settings-sub";
    legendTitle.textContent = "カテゴリ";
    this.el.appendChild(legendTitle);
    const legend = document.createElement("div");
    legend.className = "settings-legend";
    for (let i = 0; i < CATEGORY_NAMES.length; i++) {
      const item = document.createElement("span");
      item.className = "legend-item";
      const dot = document.createElement("span");
      dot.className = "legend-dot";
      dot.style.background = CATEGORY_HEX[i];
      const label = document.createElement("span");
      label.textContent = CATEGORY_NAMES[i];
      item.append(dot, label);
      legend.appendChild(item);
    }
    this.el.appendChild(legend);
  }

  toggle(): void {
    this.el.classList.toggle("hidden");
  }

  close(): void {
    this.el.classList.add("hidden");
  }

  get isOpen(): boolean {
    return !this.el.classList.contains("hidden");
  }
}
