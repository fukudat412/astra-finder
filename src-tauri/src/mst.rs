//! Prim's minimum spanning tree in O(n²) (DESIGN §4.5). n ≤ 48 by construction,
//! so the dense form is more than fast enough and fully deterministic.

fn dist2(a: [f32; 3], b: [f32; 3]) -> f32 {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    dx * dx + dy * dy + dz * dz
}

/// Returns n-1 undirected edges `(from, to)` as indices into `points`.
pub fn mst(points: &[[f32; 3]]) -> Vec<(u32, u32)> {
    let n = points.len();
    if n < 2 {
        return Vec::new();
    }

    let mut in_tree = vec![false; n];
    let mut best_dist = vec![f32::INFINITY; n];
    let mut best_from = vec![0u32; n];
    let mut edges = Vec::with_capacity(n - 1);

    in_tree[0] = true;
    for j in 1..n {
        best_dist[j] = dist2(points[0], points[j]);
        best_from[j] = 0;
    }

    for _ in 1..n {
        // Pick the closest vertex not yet in the tree.
        let mut u = usize::MAX;
        let mut ud = f32::INFINITY;
        for j in 0..n {
            if !in_tree[j] && best_dist[j] < ud {
                ud = best_dist[j];
                u = j;
            }
        }
        if u == usize::MAX {
            break; // disconnected (shouldn't happen with real coords)
        }

        in_tree[u] = true;
        edges.push((best_from[u], u as u32));

        for j in 0..n {
            if !in_tree[j] {
                let d = dist2(points[u], points[j]);
                if d < best_dist[j] {
                    best_dist[j] = d;
                    best_from[j] = u as u32;
                }
            }
        }
    }

    edges
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trivial_cases() {
        assert!(mst(&[]).is_empty());
        assert!(mst(&[[0.0, 0.0, 0.0]]).is_empty());
        assert_eq!(mst(&[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0]]).len(), 1);
    }

    #[test]
    fn spanning_edge_count() {
        let pts: Vec<[f32; 3]> = (0..10).map(|i| [i as f32, (i % 3) as f32, 0.0]).collect();
        assert_eq!(mst(&pts).len(), pts.len() - 1);
    }
}
