//! Parallel directory walk (DESIGN §1, §11). Produces a flat arena of `RawNode`
//! where a parent's index is always smaller than any of its children's, which
//! lets aggregation run as a single reverse pass.

use crate::category::{self, CATEGORY_COUNT};
use crate::model::ScanOptions;
use jwalk::WalkDir;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Instant, UNIX_EPOCH};

/// One entry in the scan arena. Files and dirs are mixed; `children` is only
/// populated for dirs.
#[derive(Debug, Clone)]
pub struct RawNode {
    pub name: String,
    pub abs_path: String, // kept for every node (needed for the FNV path hash)
    pub is_dir: bool,
    pub parent: Option<usize>,
    pub depth: u32,
    pub modified: i64,
    pub own_bytes: u64, // file size; 0 for dirs
    pub category: u8,   // file: from name; dir: dominant (filled by aggregate)
    pub truncated: bool,
    pub children: Vec<usize>,

    // Aggregates (filled by `aggregate`).
    pub total_bytes: u64,
    pub file_count_recursive: u32,
    pub dir_count_direct: u32,
    pub cat_bytes: [u64; CATEGORY_COUNT],

    // Layout results (filled by layout.rs).
    pub pos: [f32; 3],
    pub eff_r: f32, // effective cluster radius (dirs only)
}

impl RawNode {
    pub fn dir(name: String, abs_path: String, parent: Option<usize>, depth: u32, modified: i64) -> Self {
        Self {
            name,
            abs_path,
            is_dir: true,
            parent,
            depth,
            modified,
            own_bytes: 0,
            category: category::OTHER,
            truncated: false,
            children: Vec::new(),
            total_bytes: 0,
            file_count_recursive: 0,
            dir_count_direct: 0,
            cat_bytes: [0; CATEGORY_COUNT],
            pos: [0.0; 3],
            eff_r: 0.0,
        }
    }

    pub fn file(
        name: String,
        abs_path: String,
        parent: Option<usize>,
        depth: u32,
        modified: i64,
        bytes: u64,
    ) -> Self {
        let category = category::category_for_name(&name);
        Self {
            name,
            abs_path,
            is_dir: false,
            parent,
            depth,
            modified,
            own_bytes: bytes,
            category,
            truncated: false,
            children: Vec::new(),
            total_bytes: bytes,
            file_count_recursive: 0,
            dir_count_direct: 0,
            cat_bytes: [0; CATEGORY_COUNT],
            pos: [0.0; 3],
            eff_r: 0.0,
        }
    }
}

pub struct ScanResult {
    pub arena: Vec<RawNode>,
    pub files_seen: u32,
    pub dirs_seen: u32,
    pub dirs_skipped: u32,
    pub truncated: bool,
}

fn mtime_secs(md: &std::fs::Metadata) -> i64 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Does this directory contain at least one entry we would have descended into?
/// Used to decide whether a max-depth boundary dir is genuinely truncated.
fn has_visible_children(path: &Path, opts: &ScanOptions, excluded: &HashSet<String>) -> bool {
    let Ok(rd) = std::fs::read_dir(path) else {
        return false;
    };
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !opts.include_hidden && name.starts_with('.') {
            continue;
        }
        if excluded.contains(&name) {
            continue;
        }
        return true;
    }
    false
}

/// Walk `root` into an arena. `progress(files_seen, dirs_seen, current_path)` is
/// invoked, already throttled to ~100ms.
pub fn scan<F: FnMut(u32, u32, &str)>(
    root: &Path,
    opts: &ScanOptions,
    cancel: &AtomicBool,
    mut progress: F,
) -> Result<ScanResult, String> {
    let root_meta = std::fs::metadata(root).map_err(|e| format!("{root:?}: {e}"))?;
    if !root_meta.is_dir() {
        return Err("フォルダを選択してください".into());
    }

    let excluded: HashSet<String> = opts.excluded_names.iter().cloned().collect();
    let excluded_for_walk = excluded.clone();
    let include_hidden = opts.include_hidden;

    let walker = WalkDir::new(root)
        .sort(true)
        .skip_hidden(!opts.include_hidden)
        .follow_links(opts.follow_symlinks)
        .max_depth(opts.max_depth as usize)
        .process_read_dir(move |_depth, _path, _state, children| {
            children.retain(|res| match res {
                Ok(entry) => {
                    let name = entry.file_name.to_string_lossy();
                    !excluded_for_walk.contains(name.as_ref())
                }
                Err(_) => true, // keep errors so we can count skipped dirs
            });
        });

    let mut arena: Vec<RawNode> = Vec::new();
    let mut index_of: HashMap<PathBuf, usize> = HashMap::new();
    let mut files_seen: u32 = 0;
    let mut dirs_seen: u32 = 0;
    let mut dirs_skipped: u32 = 0;
    let mut truncated = false;
    let mut last_emit = Instant::now();
    let mut emitted_once = false;

    'walk: for entry in walker {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }

        let entry = match entry {
            Ok(e) => e,
            Err(_) => {
                // Unreadable directory (permission etc). Skip silently, count it.
                dirs_skipped += 1;
                continue;
            }
        };

        let path = entry.path();
        let depth = entry.depth as u32;
        let is_dir = entry.file_type().is_dir();

        let name = if depth == 0 {
            path.file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| path.to_string_lossy().to_string())
        } else {
            entry.file_name.to_string_lossy().to_string()
        };

        let md = match std::fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => {
                if is_dir {
                    dirs_skipped += 1;
                }
                continue;
            }
        };
        let modified = mtime_secs(&md);
        let abs_path = path.to_string_lossy().to_string();

        let parent_idx = if depth == 0 {
            None
        } else {
            path.parent().and_then(|p| index_of.get(p).copied())
        };

        if is_dir {
            let mut node = RawNode::dir(name, abs_path, parent_idx, depth, modified);
            // A dir sitting exactly at the depth ceiling with real content is truncated.
            if depth == opts.max_depth && has_visible_children(&path, opts, &excluded) {
                node.truncated = true;
                truncated = true;
            }
            let idx = arena.len();
            arena.push(node);
            index_of.insert(path.clone(), idx);
            if let Some(p) = parent_idx {
                arena[p].children.push(idx);
            }
            dirs_seen += 1;
        } else {
            if files_seen >= opts.max_files {
                truncated = true;
                break 'walk;
            }
            let bytes = md.len();
            let idx = arena.len();
            arena.push(RawNode::file(name, abs_path, parent_idx, depth, modified, bytes));
            if let Some(p) = parent_idx {
                arena[p].children.push(idx);
            }
            files_seen += 1;
        }

        let now = Instant::now();
        if !emitted_once || now.duration_since(last_emit).as_millis() >= 100 {
            progress(files_seen, dirs_seen, &path.to_string_lossy());
            last_emit = now;
            emitted_once = true;
        }
    }

    // Guard against a filesystem with no readable root entry.
    if arena.is_empty() {
        let _ = include_hidden;
        return Err("フォルダを選択してください".into());
    }

    Ok(ScanResult {
        arena,
        files_seen,
        dirs_seen,
        dirs_skipped,
        truncated,
    })
}

/// Post-order aggregation: dir byte totals, recursive file counts, direct subdir
/// counts, and the dominant category per dir (DESIGN §2.2, §3.2).
pub fn aggregate(arena: &mut [RawNode]) {
    let n = arena.len();

    for node in arena.iter_mut() {
        if node.is_dir {
            node.total_bytes = 0;
            node.file_count_recursive = 0;
            node.dir_count_direct = 0;
            node.cat_bytes = [0; CATEGORY_COUNT];
        } else {
            node.total_bytes = node.own_bytes;
            node.cat_bytes = [0; CATEGORY_COUNT];
            node.cat_bytes[node.category as usize] = node.own_bytes;
        }
    }

    // Children always have a larger index than their parent.
    for i in (1..n).rev() {
        let (tb, cb, is_dir, fcr) = {
            let c = &arena[i];
            (c.total_bytes, c.cat_bytes, c.is_dir, c.file_count_recursive)
        };
        let Some(p) = arena[i].parent else { continue };
        let pn = &mut arena[p];
        pn.total_bytes += tb;
        for k in 0..CATEGORY_COUNT {
            pn.cat_bytes[k] += cb[k];
        }
        if is_dir {
            pn.dir_count_direct += 1;
            pn.file_count_recursive += fcr;
        } else {
            pn.file_count_recursive += 1;
        }
    }

    for node in arena.iter_mut() {
        if node.is_dir {
            let mut best = 0usize;
            let mut best_v = 0u64;
            for (k, &v) in node.cat_bytes.iter().enumerate() {
                if v > best_v {
                    best_v = v;
                    best = k;
                }
            }
            node.category = if best_v == 0 { category::OTHER } else { best as u8 };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aggregate_rolls_up_bytes_and_dominant_category() {
        // root(0) ── src(1) ── main.rs(2, code 100), lib.rs(3, code 50)
        //         └─ notes.md(4, doc 10)
        let mut arena = vec![
            RawNode::dir("root".into(), "/r".into(), None, 0, 0),
            RawNode::dir("src".into(), "/r/src".into(), Some(0), 1, 0),
            RawNode::file("main.rs".into(), "/r/src/main.rs".into(), Some(1), 2, 0, 100),
            RawNode::file("lib.rs".into(), "/r/src/lib.rs".into(), Some(1), 2, 0, 50),
            RawNode::file("notes.md".into(), "/r/notes.md".into(), Some(0), 1, 0, 10),
        ];
        arena[0].children = vec![1, 4];
        arena[1].children = vec![2, 3];
        aggregate(&mut arena);

        assert_eq!(arena[1].total_bytes, 150);
        assert_eq!(arena[1].file_count_recursive, 2);
        assert_eq!(arena[1].category, category::CODE);
        assert_eq!(arena[0].total_bytes, 160);
        assert_eq!(arena[0].file_count_recursive, 3);
        assert_eq!(arena[0].dir_count_direct, 1);
        assert_eq!(arena[0].category, category::CODE); // 150 code vs 10 doc
    }
}
