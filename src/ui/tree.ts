// Left tree panel (v1.1 §5): dirs only, two-way synced with the galaxy's
// expand/collapse state. Full re-render per change — dir counts are small.

import { CATEGORY_HEX } from "../constants";
import { Expansion } from "../expansion";
import { GalaxyData, humanBytes } from "../galaxy";

export class Tree {
  private el: HTMLElement;
  private g: GalaxyData | null = null;
  private exp: Expansion | null = null;
  private focusId = 0;
  private childDirsOf = new Map<number, number[]>();

  onRowClick?: (nodeId: number) => void; // focus + fit
  onToggle?: (nodeId: number, expand: boolean) => void; // galaxy expand/collapse

  constructor(el: HTMLElement) {
    this.el = el;
    el.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      const row = t.closest(".tree-row") as HTMLElement | null;
      if (!row || !row.dataset.id) return;
      const id = parseInt(row.dataset.id, 10);
      if (t.classList.contains("tree-arrow")) {
        this.onToggle?.(id, !this.exp!.isExpanded(id));
      } else {
        this.onRowClick?.(id);
      }
    });
  }

  setGalaxy(g: GalaxyData, exp: Expansion): void {
    this.g = g;
    this.exp = exp;
    this.focusId = 0;
    this.childDirsOf.clear();
    for (const n of g.nodes) {
      if (n.kind !== 1) continue;
      if (n.parent != null) {
        let arr = this.childDirsOf.get(n.parent);
        if (!arr) this.childDirsOf.set(n.parent, (arr = []));
        arr.push(n.id);
      }
    }
    this.refresh();
  }

  setFocus(id: number): void {
    this.focusId = id;
    this.refresh();
    const cur = this.el.querySelector(".tree-row.current") as HTMLElement | null;
    cur?.scrollIntoView({ block: "nearest" });
  }

  /** Rebuild visible rows (expanded chain only), preserving scroll. */
  refresh(): void {
    const g = this.g;
    const exp = this.exp;
    if (!g || !exp) return;
    const scrollTop = this.el.scrollTop;
    const frag = document.createDocumentFragment();

    const addRow = (id: number, depth: number): void => {
      const node = g.nodes[id];
      const kids = this.childDirsOf.get(id) ?? [];
      const open = exp.isExpanded(id);

      const row = document.createElement("div");
      row.className = "tree-row" + (id === this.focusId ? " current" : "");
      row.dataset.id = String(id);
      row.style.paddingLeft = `${8 + depth * 14}px`;

      const arrow = document.createElement("span");
      arrow.className = "tree-arrow" + (kids.length === 0 ? " leaf" : "");
      arrow.textContent = kids.length === 0 ? "·" : open ? "▾" : "▸";
      const dot = document.createElement("span");
      dot.className = "tree-dot";
      dot.style.background = CATEGORY_HEX[node.category] ?? CATEGORY_HEX[9];
      const name = document.createElement("span");
      name.className = "tree-name";
      name.textContent = node.name;
      const size = document.createElement("span");
      size.className = "tree-size";
      size.textContent = humanBytes(node.bytes);

      row.append(arrow, dot, name, size);
      frag.appendChild(row);

      if (open) for (const c of kids) addRow(c, depth + 1);
    };

    addRow(0, 0);
    this.el.innerHTML = "";
    this.el.appendChild(frag);
    this.el.scrollTop = scrollTop;
  }
}
