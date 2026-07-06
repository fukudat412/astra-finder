//! Dummy front-end for the M1 checkpoint (DESIGN §10): scan a folder and print
//! the Galaxy meta + array counts, without a WebView.
//!
//!   cargo run --example scan_demo -- ~/Documents

use astra_finder_lib::model::{Meta, ScanOptions};
use astra_finder_lib::{layout, scanner};
use std::sync::atomic::AtomicBool;

fn main() {
    let path = std::env::args().nth(1).unwrap_or_else(|| ".".to_string());
    let opts = ScanOptions::default();
    let cancel = AtomicBool::new(false);

    let t0 = std::time::Instant::now();
    let result = match scanner::scan(std::path::Path::new(&path), &opts, &cancel, |f, d, _| {
        if f % 20000 == 0 && f > 0 {
            eprintln!("  … {f} files / {d} dirs");
        }
    }) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("scan failed: {e}");
            std::process::exit(1);
        }
    };
    let scan_ms = t0.elapsed().as_millis() as u64;

    let mut arena = result.arena;
    let t1 = std::time::Instant::now();
    scanner::aggregate(&mut arena);
    layout::layout(&mut arena);
    let layout_ms = t1.elapsed().as_millis() as u64;

    let meta = Meta {
        root_path: path.clone(),
        root_name: std::path::Path::new(&path)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or(path.clone()),
        scan_ms,
        layout_ms,
        truncated: result.truncated,
        dirs_skipped: result.dirs_skipped,
        generated_at: "demo".into(),
        ..Default::default()
    };

    let g = layout::build_galaxy(&arena, meta);

    // Optional 2nd arg: dump the full Galaxy JSON (same shape as the IPC payload)
    // so the render pipeline can be exercised in a browser without Tauri.
    if let Some(out) = std::env::args().nth(2) {
        match serde_json::to_string(&g) {
            Ok(s) => match std::fs::write(&out, s) {
                Ok(()) => eprintln!("wrote galaxy JSON → {out}"),
                Err(e) => eprintln!("failed to write {out}: {e}"),
            },
            Err(e) => eprintln!("serialize failed: {e}"),
        }
    }

    println!("── Galaxy for {path} ──");
    println!("  files={}  dirs={}", g.meta.file_count, g.meta.dir_count);
    println!(
        "  total_bytes={} ({:.2} GB)",
        g.meta.total_bytes,
        g.meta.total_bytes as f64 / 1e9
    );
    println!("  scan_ms={}  layout_ms={}", g.meta.scan_ms, g.meta.layout_ms);
    println!("  truncated={}  dirs_skipped={}", g.meta.truncated, g.meta.dirs_skipped);
    println!(
        "  stars={}  anchors={}  lines={}  labels={}",
        g.stars.count, g.anchors.count, g.lines.count, g.labels.count
    );
    println!(
        "  stars.position.len={} (== 3*stars={})",
        g.stars.position.len(),
        3 * g.stars.count
    );
    println!(
        "  lines.position.len={} (== 6*lines={})",
        g.lines.position.len(),
        6 * g.lines.count
    );
    // A couple of sample star positions for sanity.
    if g.stars.count > 0 {
        println!(
            "  star[0] node_id={} pos=({:.1},{:.1},{:.1}) size={:.2} cat={}",
            g.stars.node_id[0],
            g.stars.position[0],
            g.stars.position[1],
            g.stars.position[2],
            g.stars.size[0],
            g.stars.category[0]
        );
    }
    // Top 3 labels.
    for i in 0..g.labels.count.min(3) as usize {
        println!(
            "  label[{i}] '{}' importance={:.2}",
            g.labels.text[i], g.labels.importance[i]
        );
    }
}
