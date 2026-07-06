// Thin wrappers over the Tauri command / event / dialog APIs (DESIGN §2.1).

import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { GalaxyData, toGalaxyData } from "./galaxy";

export interface ScanOptions {
  include_hidden: boolean;
  follow_symlinks: boolean;
  max_files: number;
  max_depth: number;
  excluded_names: string[];
}

export interface ScanProgress {
  phase: "scan" | "layout";
  files_seen: number;
  dirs_seen: number;
  current_path: string;
}

export function defaultScanOptions(includeHidden: boolean): ScanOptions {
  return {
    include_hidden: includeHidden,
    follow_symlinks: false,
    max_files: 150_000,
    max_depth: 8,
    excluded_names: ["node_modules", ".git", "target", ".cache", ".Trash"],
  };
}

export async function pickFolder(): Promise<string | null> {
  const res = await open({ directory: true, multiple: false });
  return typeof res === "string" ? res : null;
}

export async function scanGalaxy(path: string, opts: ScanOptions): Promise<GalaxyData> {
  const raw = await invoke("scan_galaxy", { path, opts });
  return toGalaxyData(raw as never);
}

export async function cancelScan(): Promise<void> {
  await invoke("cancel_scan");
}

export async function revealInFinder(path: string): Promise<void> {
  await invoke("reveal_in_finder", { path });
}

export async function openPath(path: string): Promise<void> {
  await invoke("open_path", { path });
}

export function onScanProgress(cb: (p: ScanProgress) => void): Promise<UnlistenFn> {
  return listen<ScanProgress>("scan-progress", (e) => cb(e.payload));
}
