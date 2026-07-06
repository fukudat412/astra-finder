//! serde structures for the IPC boundary (DESIGN §2). The `Galaxy` payload is a
//! GPU-ready set of flat arrays plus a node table for interaction.

use serde::{Deserialize, Serialize};

/// Options forwarded from the front-end when starting a scan (DESIGN §2.1).
#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct ScanOptions {
    pub include_hidden: bool,
    pub follow_symlinks: bool,
    pub max_files: u32,
    pub max_depth: u32,
    pub excluded_names: Vec<String>,
}

impl Default for ScanOptions {
    fn default() -> Self {
        Self {
            include_hidden: false,
            follow_symlinks: false,
            max_files: 150_000,
            max_depth: 8,
            excluded_names: vec![
                "node_modules".into(),
                ".git".into(),
                "target".into(),
                ".cache".into(),
                ".Trash".into(),
            ],
        }
    }
}

/// Progress event payload emitted as `scan-progress` (throttled ~100ms).
#[derive(Debug, Clone, Serialize)]
pub struct ScanProgress {
    pub phase: &'static str, // "scan" | "layout"
    pub files_seen: u32,
    pub dirs_seen: u32,
    pub current_path: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Meta {
    pub root_path: String,
    pub root_name: String,
    pub file_count: u32,
    pub dir_count: u32,
    pub total_bytes: u64,
    pub scan_ms: u64,
    pub layout_ms: u64,
    pub truncated: bool,
    pub generated_at: String,
    /// Directories skipped due to permission errors (DESIGN §11). Not shown in HUD.
    pub dirs_skipped: u32,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Cluster {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub r: f32,
}

/// Interaction-side node record. Array index === `id` (DESIGN §2.2).
#[derive(Debug, Serialize)]
pub struct Node {
    pub id: u32,
    pub parent: Option<u32>,
    pub name: String,
    pub kind: u8, // 0=file, 1=dir
    pub bytes: u64,
    pub modified: i64,
    pub category: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>, // dirs only; file path rebuilt on the front-end
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dir_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cluster: Option<Cluster>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    /// Dirs only: [start,end) star indices of the whole subtree (DFS-contiguous,
    /// v1.1 §1). Drives per-star visibility on collapse.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub star_range: Option<[u32; 2]>,
    /// Dirs only: [start,end) line indices of the whole subtree.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_range: Option<[u32; 2]>,
    /// Dirs only: [start,end) anchor indices of the subtree; start is this dir's
    /// own anchor (pre-order), so collapse hides (start+1..end).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor_range: Option<[u32; 2]>,
}

#[derive(Debug, Default, Serialize)]
pub struct Stars {
    pub count: u32,
    pub node_id: Vec<u32>,
    pub position: Vec<f32>, // x,y,z * count
    pub size: Vec<f32>,
    pub category: Vec<u8>,
    pub seed: Vec<f32>,
}

#[derive(Debug, Default, Serialize)]
pub struct Anchors {
    pub count: u32,
    pub node_id: Vec<u32>,
    pub position: Vec<f32>, // x,y,z * count
    pub size: Vec<f32>,
    pub seed: Vec<f32>,
}

#[derive(Debug, Default, Serialize)]
pub struct Lines {
    pub count: u32,
    pub position: Vec<f32>, // x1,y1,z1,x2,y2,z2 * count
    pub category: Vec<u8>,
    pub kind: Vec<u8>, // 0=star-star MST, 1=parent->child anchor
}

#[derive(Debug, Default, Serialize)]
pub struct Labels {
    pub count: u32,
    pub node_id: Vec<u32>,
    pub position: Vec<f32>, // x,y,z * count
    pub text: Vec<String>,
    pub importance: Vec<f32>,
}

#[derive(Debug, Serialize)]
pub struct Galaxy {
    pub meta: Meta,
    pub nodes: Vec<Node>,
    pub stars: Stars,
    pub anchors: Anchors,
    pub lines: Lines,
    pub labels: Labels,
}
