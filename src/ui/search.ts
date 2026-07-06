// Search over node names (DESIGN §7.5): ≥2 chars, substring match, ≤500 hits.
// Matched file stars get flag bit0; Enter cycles focus; Esc clears.

import { GalaxyData } from "../galaxy";

const MAX_HITS = 500;

export class Search {
  private input: HTMLInputElement;
  private countEl: HTMLElement;
  private g: GalaxyData | null = null;
  private nodeToStar = new Map<number, number>();
  private matches: number[] = []; // star indices
  private cursor = -1;

  onFilter?: (flags: Uint8Array | null, active: boolean) => void;
  onFocusStar?: (starIndex: number) => void;

  constructor(input: HTMLInputElement, countEl: HTMLElement) {
    this.input = input;
    this.countEl = countEl;
    input.addEventListener("input", () => this.recompute());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.next();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.clear();
        input.blur();
      }
    });
  }

  setGalaxy(g: GalaxyData): void {
    this.g = g;
    this.nodeToStar.clear();
    for (let i = 0; i < g.stars.count; i++) this.nodeToStar.set(g.stars.node_id[i], i);
    this.clear();
  }

  focusInput(): void {
    this.input.focus();
    this.input.select();
  }

  private recompute(): void {
    if (!this.g) return;
    const q = this.input.value.trim().toLowerCase();
    if (q.length < 2) {
      this.clear(false);
      return;
    }
    const flags = new Uint8Array(this.g.stars.count);
    this.matches = [];
    for (const node of this.g.nodes) {
      if (node.kind !== 0) continue;
      if (!node.name.toLowerCase().includes(q)) continue;
      const si = this.nodeToStar.get(node.id);
      if (si === undefined) continue;
      flags[si] = 1;
      this.matches.push(si);
      if (this.matches.length >= MAX_HITS) break;
    }
    this.cursor = -1;
    this.countEl.textContent = this.matches.length
      ? `${this.matches.length}${this.matches.length >= MAX_HITS ? "+" : ""} 件`
      : "0 件";
    this.onFilter?.(flags, true);
  }

  private next(): void {
    if (!this.matches.length) return;
    this.cursor = (this.cursor + 1) % this.matches.length;
    this.onFocusStar?.(this.matches[this.cursor]);
  }

  clear(clearInput = true): void {
    if (clearInput) this.input.value = "";
    this.matches = [];
    this.cursor = -1;
    this.countEl.textContent = "";
    this.onFilter?.(null, false);
  }
}
