//! Galaxy layout — the heart of the app (DESIGN §4). Fully deterministic: every
//! placement derives from FNV path hashes and fixed Fibonacci spirals, never
//! from RNG or wall-clock, so the same tree always yields the same galaxy.

use crate::model::{Anchors, Cluster, Galaxy, Labels, Lines, Meta, Node, Stars};
use crate::mst;
use crate::scanner::RawNode;

const R: f32 = 600.0; // galaxy radius (DESIGN §3.1)
const GOLDEN_ANGLE: f32 = 2.399_963_23;
const TWO_PI: f32 = 6.283_185_307;

/// FNV-1a 64-bit → [0,1) (DESIGN §4).
pub fn hash01(s: &str) -> f32 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    ((h >> 40) as f32) / 16_777_216.0
}

// ---- tiny vec3 helpers -----------------------------------------------------

type V3 = [f32; 3];

#[inline]
fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
#[inline]
fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
#[inline]
fn scale(a: V3, s: f32) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
#[inline]
fn dot(a: V3, b: V3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
#[inline]
fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
#[inline]
fn length(a: V3) -> f32 {
    dot(a, a).sqrt()
}
#[inline]
fn normalize(a: V3) -> V3 {
    let l = length(a);
    if l < 1e-8 {
        [0.0, 1.0, 0.0]
    } else {
        scale(a, 1.0 / l)
    }
}
#[cfg(test)]
#[inline]
fn dist(a: V3, b: V3) -> f32 {
    length(sub(a, b))
}

// ---- placement primitives --------------------------------------------------

fn cluster_r(file_count_recursive: u32) -> f32 {
    (14.0 * (file_count_recursive as f32).powf(0.42)).clamp(10.0, 180.0)
}

/// n roughly-even directions on the unit sphere (DESIGN §4.2-1).
fn fib_sphere(n: usize) -> Vec<V3> {
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let y = 1.0 - 2.0 * (i as f32 + 0.5) / (n as f32);
        let r = (1.0 - y * y).max(0.0).sqrt();
        let theta = i as f32 * GOLDEN_ANGLE;
        out.push([r * theta.cos(), y, r * theta.sin()]);
    }
    out
}

/// Rotate `v` by Ry(ay) then Rx(ax) (DESIGN §4.3-1).
fn rot_yx(v: V3, ay: f32, ax: f32) -> V3 {
    let (sy, cy) = ay.sin_cos();
    let x1 = cy * v[0] + sy * v[2];
    let y1 = v[1];
    let z1 = -sy * v[0] + cy * v[2];
    let (sx, cx) = ax.sin_cos();
    [x1, cx * y1 - sx * z1, sx * y1 + cx * z1]
}

/// Push overlapping clusters apart (DESIGN §4.2-5). Vertical push is damped to
/// keep the disk flat. Gauss-Seidel; converges geometrically per pair.
fn resolve_overlap(centers: &mut [V3], radii: &[f32], iters: usize, margin: f32) {
    let m = centers.len();
    for _ in 0..iters {
        for a in 0..m {
            for b in (a + 1)..m {
                let d = sub(centers[b], centers[a]);
                let mut dist_ab = length(d);
                let need = radii[a] + radii[b] + margin;
                if dist_ab < need {
                    let mut dir = if dist_ab < 1e-4 {
                        // Deterministic separation for (near-)coincident centers.
                        let axis = (a * 131 + b * 17) % 3;
                        let mut e = [0.0f32; 3];
                        e[axis] = 1.0;
                        dist_ab = 1e-4;
                        e
                    } else {
                        scale(d, 1.0 / dist_ab)
                    };
                    let push = (need - dist_ab) * 0.5;
                    dir[1] *= 0.5;
                    let mv = scale(dir, push);
                    centers[a] = sub(centers[a], mv);
                    centers[b] = add(centers[b], mv);
                }
            }
        }
    }
}

/// Place a dir's direct file stars on a tilted golden-angle disk (DESIGN §4.4).
fn place_files(arena: &mut [RawNode], dir_idx: usize, files: &[usize], disc_r: f32) {
    let n = files.len();
    if n == 0 {
        return;
    }
    let center = arena[dir_idx].pos;
    let dir_path = arena[dir_idx].abs_path.clone();
    let h = hash01(&dir_path);
    let tilt = h * 0.61; // ≤ ~35°
    let azimuth = hash01(&format!("{dir_path}n")) * TWO_PI;
    let (st, ct) = tilt.sin_cos();
    let (sa, ca) = azimuth.sin_cos();
    let normal = [st * ca, ct, st * sa];
    let u = normalize(cross(normal, [1.0, 0.0, 0.0]));
    let v = cross(normal, u);

    // Bigger files toward the center; deterministic tie-break by path.
    let mut order = files.to_vec();
    order.sort_by(|&a, &b| {
        arena[b]
            .own_bytes
            .cmp(&arena[a].own_bytes)
            .then_with(|| arena[a].abs_path.cmp(&arena[b].abs_path))
    });

    for (i, &fi) in order.iter().enumerate() {
        let phi = i as f32 * GOLDEN_ANGLE + h * TWO_PI;
        let rho = disc_r * ((i as f32 + 0.5) / n as f32).sqrt() * 0.9;
        let (sp, cp) = phi.sin_cos();
        let jitter = disc_r * 0.12 * (hash01(&arena[fi].abs_path) - 0.5) * 2.0;
        arena[fi].pos = [
            center[0] + u[0] * rho * cp + v[0] * rho * sp + normal[0] * jitter,
            center[1] + u[1] * rho * cp + v[1] * rho * sp + normal[1] * jitter,
            center[2] + u[2] * rho * cp + v[2] * rho * sp + normal[2] * jitter,
        ];
    }
}

fn child_dirs(arena: &[RawNode], idx: usize) -> Vec<usize> {
    arena[idx]
        .children
        .iter()
        .copied()
        .filter(|&c| arena[c].is_dir)
        .collect()
}

fn child_files(arena: &[RawNode], idx: usize) -> Vec<usize> {
    arena[idx]
        .children
        .iter()
        .copied()
        .filter(|&c| !arena[c].is_dir)
        .collect()
}

/// Place the root's direct child dirs as constellations across the galaxy disk
/// (DESIGN §4.2).
fn place_first_hierarchy(arena: &mut [RawNode], dirs: &[usize]) {
    let n = dirs.len();
    if n == 0 {
        return;
    }
    let base = fib_sphere(n);
    let mut centers = Vec::with_capacity(n);
    let mut radii = Vec::with_capacity(n);
    for (i, &ci) in dirs.iter().enumerate() {
        let mut d = base[i];
        d[1] *= 0.38; // flatten toward a disk
        let d = normalize(d);
        let eff = cluster_r(arena[ci].file_count_recursive);
        arena[ci].eff_r = eff;
        let dist_i = R * (0.6 + 0.5 * hash01(&arena[ci].abs_path));
        centers.push(scale(d, dist_i));
        radii.push(eff);
    }
    resolve_overlap(&mut centers, &radii, 24, 18.0);
    for (i, &ci) in dirs.iter().enumerate() {
        arena[ci].pos = centers[i];
    }
}

/// Recursively place a dir's sub-dirs and files (DESIGN §4.3, §4.4).
fn place_dir(arena: &mut [RawNode], dir_idx: usize) {
    let center = arena[dir_idx].pos;
    let eff_r = arena[dir_idx].eff_r;

    let dirs = child_dirs(arena, dir_idx);
    if !dirs.is_empty() {
        let k = dirs.len();
        let base = fib_sphere(k);
        let parent_hash = hash01(&arena[dir_idx].abs_path);
        let ay = parent_hash * TWO_PI;
        let ax = parent_hash * 0.9;
        let mut centers = Vec::with_capacity(k);
        let mut radii = Vec::with_capacity(k);
        for (i, &ci) in dirs.iter().enumerate() {
            let d = rot_yx(base[i], ay, ax);
            let hc = hash01(&arena[ci].abs_path);
            let dist_i = eff_r * (0.55 + 0.30 * hc);
            let child_eff = cluster_r(arena[ci].file_count_recursive).min(eff_r * 0.45);
            arena[ci].eff_r = child_eff;
            centers.push(add(center, scale(d, dist_i)));
            radii.push(child_eff);
        }
        resolve_overlap(&mut centers, &radii, 12, 18.0);
        for (i, &ci) in dirs.iter().enumerate() {
            arena[ci].pos = centers[i];
        }
    }

    let files = child_files(arena, dir_idx);
    place_files(arena, dir_idx, &files, eff_r * 0.55);

    for ci in dirs {
        place_dir(arena, ci);
    }
}

/// Assign positions and cluster radii to every node in the arena.
pub fn layout(arena: &mut [RawNode]) {
    if arena.is_empty() {
        return;
    }
    arena[0].pos = [0.0, 0.0, 0.0];
    arena[0].eff_r = cluster_r(arena[0].file_count_recursive);

    let root_dirs = child_dirs(arena, 0);
    place_first_hierarchy(arena, &root_dirs);

    let root_files = child_files(arena, 0);
    let root_disc = arena[0].eff_r * 0.5; // DESIGN §4.2-6
    place_files(arena, 0, &root_files, root_disc);

    for ci in root_dirs {
        place_dir(arena, ci);
    }
}

// ---- star / anchor sizing --------------------------------------------------

pub fn star_size(bytes: u64) -> f32 {
    (1.6 + 1.1 * (1.0 + bytes as f32 / 1024.0).log10()).clamp(1.6, 7.0)
}

pub fn anchor_size(file_count_recursive: u32) -> f32 {
    (4.0 + 1.4 * (1.0 + file_count_recursive as f32).log10()).clamp(4.0, 12.0)
}

fn label_importance(bytes: u64, depth: u32) -> f32 {
    (1.0 + bytes as f32).log2() * 0.82f32.powi(depth as i32)
}

// ---- flatten to Galaxy -----------------------------------------------------

const MAX_LABELS: usize = 120;
const MST_CAP: usize = 48;

/// Emit one dir's anchor, lines, and direct file stars, then recurse into its
/// child dirs, so every dir's subtree occupies DFS-contiguous ranges of the
/// stars / lines / anchors arrays (v1.1 §1). Ranges are written into `nodes`.
fn emit_dir(
    arena: &[RawNode],
    dir_idx: usize,
    nodes: &mut [Node],
    stars: &mut Stars,
    anchors: &mut Anchors,
    lines: &mut Lines,
) {
    let node = &arena[dir_idx];
    let anchor_start = anchors.node_id.len() as u32;
    let star_start = stars.node_id.len() as u32;
    let line_start = lines.kind.len() as u32;

    anchors.node_id.push(dir_idx as u32);
    anchors.position.extend_from_slice(&node.pos);
    anchors.size.push(anchor_size(node.file_count_recursive));
    anchors.seed.push(hash01(&format!("{}a", node.abs_path)));

    // parent → child anchor lines (kind 1)
    for &cj in &node.children {
        if arena[cj].is_dir {
            lines.position.extend_from_slice(&node.pos);
            lines.position.extend_from_slice(&arena[cj].pos);
            lines.category.push(arena[cj].category);
            lines.kind.push(1);
        }
    }

    // MST over direct file stars (kind 0)
    let mut file_children: Vec<usize> =
        node.children.iter().copied().filter(|&c| !arena[c].is_dir).collect();
    if file_children.len() >= 2 {
        if file_children.len() > MST_CAP {
            file_children.sort_by(|&a, &b| {
                arena[b]
                    .own_bytes
                    .cmp(&arena[a].own_bytes)
                    .then_with(|| arena[a].abs_path.cmp(&arena[b].abs_path))
            });
            file_children.truncate(MST_CAP);
        }
        let pts: Vec<V3> = file_children.iter().map(|&c| arena[c].pos).collect();
        for (a, b) in mst::mst(&pts) {
            lines.position.extend_from_slice(&pts[a as usize]);
            lines.position.extend_from_slice(&pts[b as usize]);
            lines.category.push(node.category);
            lines.kind.push(0);
        }
    }

    // direct file stars
    for &cj in &node.children {
        let child = &arena[cj];
        if !child.is_dir {
            stars.node_id.push(cj as u32);
            stars.position.extend_from_slice(&child.pos);
            stars.size.push(star_size(child.own_bytes));
            stars.category.push(child.category);
            stars.seed.push(hash01(&child.abs_path));
        }
    }

    // recurse: child dirs
    for &cj in &node.children {
        if arena[cj].is_dir {
            emit_dir(arena, cj, nodes, stars, anchors, lines);
        }
    }

    nodes[dir_idx].star_range = Some([star_start, stars.node_id.len() as u32]);
    nodes[dir_idx].line_range = Some([line_start, lines.kind.len() as u32]);
    nodes[dir_idx].anchor_range = Some([anchor_start, anchors.node_id.len() as u32]);
}

/// Build the GPU-ready `Galaxy` payload from a laid-out arena (DESIGN §4.7).
/// `meta` carries root info / timings; counts are filled here.
pub fn build_galaxy(arena: &[RawNode], mut meta: Meta) -> Galaxy {
    let mut nodes = Vec::with_capacity(arena.len());
    let mut stars = Stars::default();
    let mut anchors = Anchors::default();
    let mut lines = Lines::default();
    let mut label_pool: Vec<(usize, f32)> = Vec::new();

    let mut file_count = 0u32;
    let mut dir_count = 0u32;

    // Node table in arena order (index === id); ranges are filled by emit_dir.
    for (i, node) in arena.iter().enumerate() {
        if node.is_dir {
            dir_count += 1;
            label_pool.push((i, label_importance(node.total_bytes, node.depth)));
        } else {
            file_count += 1;
        }
        nodes.push(Node {
            id: i as u32,
            parent: node.parent.map(|p| p as u32),
            name: node.name.clone(),
            kind: if node.is_dir { 1 } else { 0 },
            bytes: node.total_bytes,
            modified: node.modified,
            category: node.category,
            path: if node.is_dir {
                Some(node.abs_path.clone())
            } else {
                None
            },
            file_count: if node.is_dir {
                Some(node.file_count_recursive)
            } else {
                None
            },
            dir_count: if node.is_dir {
                Some(node.dir_count_direct)
            } else {
                None
            },
            cluster: if node.is_dir {
                Some(Cluster {
                    x: node.pos[0],
                    y: node.pos[1],
                    z: node.pos[2],
                    r: node.eff_r,
                })
            } else {
                None
            },
            truncated: if node.truncated { Some(true) } else { None },
            star_range: None,
            line_range: None,
            anchor_range: None,
        });
    }

    // GPU arrays in DFS order so each dir's subtree is a contiguous range.
    if !arena.is_empty() && arena[0].is_dir {
        emit_dir(arena, 0, &mut nodes, &mut stars, &mut anchors, &mut lines);
    }

    stars.count = stars.node_id.len() as u32;
    anchors.count = anchors.node_id.len() as u32;
    lines.count = lines.kind.len() as u32;

    // Top-N labels by importance.
    label_pool.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    label_pool.truncate(MAX_LABELS);
    let mut labels = Labels::default();
    for (idx, importance) in label_pool {
        labels.node_id.push(idx as u32);
        labels.position.extend_from_slice(&arena[idx].pos);
        labels.text.push(arena[idx].name.clone());
        labels.importance.push(importance);
    }
    labels.count = labels.node_id.len() as u32;

    meta.file_count = file_count;
    meta.dir_count = dir_count;
    meta.total_bytes = arena.first().map(|n| n.total_bytes).unwrap_or(0);

    Galaxy {
        meta,
        nodes,
        stars,
        anchors,
        lines,
        labels,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::{aggregate, RawNode};

    // ---- test 1: hash01 snapshot (DESIGN §4.7) ----
    #[test]
    fn hash01_snapshot() {
        assert!((hash01("") - 0.796_670_675).abs() < 1e-6);
        assert!((hash01("astra") - 0.615_687_370).abs() < 1e-6);
        assert!((hash01("/tmp/demo") - 0.709_090_769).abs() < 1e-6);
        for s in ["a", "b", "xyz", "/very/long/path/name.txt"] {
            let v = hash01(s);
            assert!((0.0..1.0).contains(&v), "hash01({s}) out of range: {v}");
        }
    }

    fn synthetic_tree() -> Vec<RawNode> {
        // root(0)
        //  ├─ src(1) ── main.rs, lib.rs, mod.rs (files)
        //  ├─ assets(2) ── logo.png, hero.jpg, icon.svg, bg.webp (files)
        //  ├─ docs(3) ── readme.md, guide.md (files)
        //  └─ top.txt (file, directly under root)
        let mut a = vec![RawNode::dir("root".into(), "/demo".into(), None, 0, 0)];
        let dirs = [("src", "/demo/src"), ("assets", "/demo/assets"), ("docs", "/demo/docs")];
        let mut dir_idx = Vec::new();
        for (name, path) in dirs {
            let idx = a.len();
            a.push(RawNode::dir(name.into(), path.into(), Some(0), 1, 0));
            a[0].children.push(idx);
            dir_idx.push(idx);
        }
        let files: [(usize, &str, &str, u64); 10] = [
            (dir_idx[0], "main.rs", "/demo/src/main.rs", 15120),
            (dir_idx[0], "lib.rs", "/demo/src/lib.rs", 10176),
            (dir_idx[0], "mod.rs", "/demo/src/mod.rs", 2048),
            (dir_idx[1], "logo.png", "/demo/assets/logo.png", 88000),
            (dir_idx[1], "hero.jpg", "/demo/assets/hero.jpg", 240000),
            (dir_idx[1], "icon.svg", "/demo/assets/icon.svg", 1200),
            (dir_idx[1], "bg.webp", "/demo/assets/bg.webp", 64000),
            (dir_idx[2], "readme.md", "/demo/docs/readme.md", 5000),
            (dir_idx[2], "guide.md", "/demo/docs/guide.md", 9000),
            (0, "top.txt", "/demo/top.txt", 300),
        ];
        for (p, name, path, bytes) in files {
            let idx = a.len();
            a.push(RawNode::file(name.into(), path.into(), Some(p), (a[p].depth + 1) as u32, 0, bytes));
            a[p].children.push(idx);
        }
        aggregate(&mut a);
        a
    }

    // ---- test 2: layout determinism (DESIGN §4.7) ----
    #[test]
    fn layout_is_deterministic() {
        let mut a = synthetic_tree();
        let mut b = synthetic_tree();
        layout(&mut a);
        layout(&mut b);
        assert_eq!(a.len(), b.len());
        for i in 0..a.len() {
            assert_eq!(a[i].pos, b[i].pos, "node {i} position differs");
            assert_eq!(a[i].eff_r.to_bits(), b[i].eff_r.to_bits(), "node {i} radius differs");
        }
        let g1 = build_galaxy(&a, Meta::default());
        let g2 = build_galaxy(&b, Meta::default());
        assert_eq!(g1.stars.position, g2.stars.position);
        assert_eq!(g1.lines.position, g2.lines.position);
        assert_eq!(g1.anchors.position, g2.anchors.position);
    }

    // ---- test 3: overlap resolution (DESIGN §4.7) ----
    #[test]
    fn resolve_overlap_separates_clusters() {
        // Three clusters starting on top of each other along x.
        let mut centers = vec![[0.0, 0.0, 0.0], [20.0, 0.0, 0.0], [40.0, 0.0, 0.0]];
        let radii = [30.0, 30.0, 30.0];
        resolve_overlap(&mut centers, &radii, 96, 18.0);
        for i in 0..centers.len() {
            for j in (i + 1)..centers.len() {
                let d = dist(centers[i], centers[j]);
                assert!(d >= radii[i] + radii[j] + 17.9, "pair {i},{j}: dist {d}");
            }
        }
    }

    // ---- v1.1 §1: DFS-contiguous subtree ranges ----
    #[test]
    fn subtree_ranges_are_contiguous_and_nested() {
        let mut a = synthetic_tree();
        layout(&mut a);
        let g = build_galaxy(&a, Meta::default());

        let range = |id: usize, f: fn(&Node) -> Option<[u32; 2]>| f(&g.nodes[id]).unwrap();
        let root_sr = range(0, |n| n.star_range);
        let root_lr = range(0, |n| n.line_range);
        let root_ar = range(0, |n| n.anchor_range);

        // Root ranges cover every emitted element.
        assert_eq!(root_sr, [0, g.stars.count]);
        assert_eq!(root_lr, [0, g.lines.count]);
        assert_eq!(root_ar, [0, g.anchors.count]);

        let dirs: Vec<usize> = g
            .nodes
            .iter()
            .filter(|n| n.kind == 1)
            .map(|n| n.id as usize)
            .collect();
        for &d in &dirs {
            let sr = range(d, |n| n.star_range);
            let lr = range(d, |n| n.line_range);
            let ar = range(d, |n| n.anchor_range);
            assert!(sr[0] <= sr[1] && lr[0] <= lr[1] && ar[0] < ar[1], "dir {d} range order");
            // The dir's own anchor sits at the start of its anchor range (pre-order).
            assert_eq!(g.anchors.node_id[ar[0] as usize], d as u32, "dir {d} own anchor first");
            // Every star in the range belongs to the subtree (walk parents up to d).
            for s in sr[0]..sr[1] {
                let mut cur = g.stars.node_id[s as usize] as usize;
                let mut inside = false;
                while let Some(p) = g.nodes[cur].parent {
                    if p as usize == d {
                        inside = true;
                        break;
                    }
                    cur = p as usize;
                }
                assert!(inside || d == 0, "star {s} outside dir {d} subtree");
            }
            // Child ranges nest inside the parent; siblings do not overlap.
            for &c in &dirs {
                if g.nodes[c].parent == Some(d as u32) {
                    let cs = range(c, |n| n.star_range);
                    assert!(cs[0] >= sr[0] && cs[1] <= sr[1], "child {c} star range not nested in {d}");
                    for &c2 in &dirs {
                        if c2 != c && g.nodes[c2].parent == Some(d as u32) {
                            let cs2 = range(c2, |n| n.star_range);
                            assert!(
                                cs[1] <= cs2[0] || cs2[1] <= cs[0],
                                "sibling star ranges overlap: {c} vs {c2}"
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn first_hierarchy_respects_margin() {
        // A root with many child dirs of varying sizes; after layout every pair
        // of first-hierarchy clusters must clear ra+rb+17.9 (DESIGN §4.7).
        let mut a = vec![RawNode::dir("root".into(), "/r".into(), None, 0, 0)];
        for d in 0..24usize {
            let di = a.len();
            a.push(RawNode::dir(format!("dir{d}"), format!("/r/dir{d}"), Some(0), 1, 0));
            a[0].children.push(di);
            let nf = 2 + (d % 8);
            for f in 0..nf {
                let fi = a.len();
                a.push(RawNode::file(
                    format!("f{f}.rs"),
                    format!("/r/dir{d}/f{f}.rs"),
                    Some(di),
                    2,
                    0,
                    1000 * (f as u64 + 1),
                ));
                a[di].children.push(fi);
            }
        }
        aggregate(&mut a);
        layout(&mut a);
        let dirs = child_dirs(&a, 0);
        for i in 0..dirs.len() {
            for j in (i + 1)..dirs.len() {
                let d = dist(a[dirs[i]].pos, a[dirs[j]].pos);
                let need = a[dirs[i]].eff_r + a[dirs[j]].eff_r + 17.9;
                assert!(d >= need, "pair {i},{j}: dist {d} < need {need}");
            }
        }
    }
}
