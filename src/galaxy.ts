// Galaxy payload types + conversion of the raw IPC number[] arrays into GPU-ready
// typed arrays (DESIGN §2.2). The raw number[] are dropped after conversion.

export interface GalaxyMeta {
  root_path: string;
  root_name: string;
  file_count: number;
  dir_count: number;
  total_bytes: number;
  scan_ms: number;
  layout_ms: number;
  truncated: boolean;
  generated_at: string;
  dirs_skipped?: number;
}

export interface GalaxyNode {
  id: number;
  parent: number | null;
  name: string;
  kind: 0 | 1;
  bytes: number;
  modified: number;
  category: number;
  path?: string;
  file_count?: number;
  dir_count?: number;
  cluster?: { x: number; y: number; z: number; r: number };
  truncated?: boolean;
  /** Dirs only (v1.1 §1): DFS-contiguous [start,end) into stars/lines/anchors. */
  star_range?: [number, number];
  line_range?: [number, number];
  anchor_range?: [number, number];
}

export interface StarArrays {
  count: number;
  node_id: Uint32Array;
  position: Float32Array;
  size: Float32Array;
  category: Uint8Array;
  seed: Float32Array;
}

export interface AnchorArrays {
  count: number;
  node_id: Uint32Array;
  position: Float32Array;
  size: Float32Array;
  seed: Float32Array;
}

export interface LineArrays {
  count: number;
  position: Float32Array;
  category: Uint8Array;
  kind: Uint8Array;
}

export interface LabelArrays {
  count: number;
  node_id: Uint32Array;
  position: Float32Array;
  text: string[];
  importance: Float32Array;
}

export interface GalaxyData {
  meta: GalaxyMeta;
  nodes: GalaxyNode[];
  stars: StarArrays;
  anchors: AnchorArrays;
  lines: LineArrays;
  labels: LabelArrays;
}

// Shape of the raw IPC response (number[] everywhere).
interface RawGalaxy {
  meta: GalaxyMeta;
  nodes: GalaxyNode[];
  stars: { count: number; node_id: number[]; position: number[]; size: number[]; category: number[]; seed: number[] };
  anchors: { count: number; node_id: number[]; position: number[]; size: number[]; seed: number[] };
  lines: { count: number; position: number[]; category: number[]; kind: number[] };
  labels: { count: number; node_id: number[]; position: number[]; text: string[]; importance: number[] };
}

export function toGalaxyData(raw: RawGalaxy): GalaxyData {
  return {
    meta: raw.meta,
    nodes: raw.nodes,
    stars: {
      count: raw.stars.count,
      node_id: new Uint32Array(raw.stars.node_id),
      position: new Float32Array(raw.stars.position),
      size: new Float32Array(raw.stars.size),
      category: new Uint8Array(raw.stars.category),
      seed: new Float32Array(raw.stars.seed),
    },
    anchors: {
      count: raw.anchors.count,
      node_id: new Uint32Array(raw.anchors.node_id),
      position: new Float32Array(raw.anchors.position),
      size: new Float32Array(raw.anchors.size),
      seed: new Float32Array(raw.anchors.seed),
    },
    lines: {
      count: raw.lines.count,
      position: new Float32Array(raw.lines.position),
      category: new Uint8Array(raw.lines.category),
      kind: new Uint8Array(raw.lines.kind),
    },
    labels: {
      count: raw.labels.count,
      node_id: new Uint32Array(raw.labels.node_id),
      position: new Float32Array(raw.labels.position),
      text: raw.labels.text,
      importance: new Float32Array(raw.labels.importance),
    },
  };
}

/** Rebuild a file/dir absolute path from the node table (DESIGN §2.2). */
export function nodePath(nodes: GalaxyNode[], id: number): string {
  const n = nodes[id];
  if (n.path) return n.path;
  if (n.parent == null) return n.name;
  return nodePath(nodes, n.parent) + "/" + n.name;
}

/** Human-readable byte size, e.g. 1.4 GB. */
export function humanBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  const u = ["KB", "MB", "GB", "TB", "PB"];
  let i = -1;
  let v = b;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < u.length - 1);
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

/** Middle-ellipsize a long path, keeping head/tail (DESIGN §11). */
export function midEllipsis(s: string, keep = 24): string {
  if (s.length <= keep * 2 + 1) return s;
  return s.slice(0, keep) + "…" + s.slice(-keep);
}
