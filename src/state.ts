// App-level state: mode machine, persisted settings, and last-root memory
// (DESIGN §9). Kept intentionally small — most transient state lives in main.ts.

export type AppMode = "idle" | "scanning" | "ready";

export interface Settings {
  showLines: boolean;
  showLabels: boolean;
  drift: boolean;
  includeHidden: boolean;
  qualityLow: boolean;
  showMinimap: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  showLines: true,
  showLabels: true,
  drift: true,
  includeHidden: false,
  qualityLow: false,
  showMinimap: true,
};

const SETTINGS_KEY = "astra.settings";
const LAST_ROOT_KEY = "astra.lastRoot";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

export function loadLastRoot(): string | null {
  try {
    return localStorage.getItem(LAST_ROOT_KEY);
  } catch {
    return null;
  }
}

export function saveLastRoot(path: string): void {
  try {
    localStorage.setItem(LAST_ROOT_KEY, path);
  } catch {
    /* ignore */
  }
}
