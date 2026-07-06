//! Tauri command handlers (DESIGN §2.1). The heavy scan+layout runs on a worker
//! thread (`async` command) and streams `scan-progress` events to the front-end.

use crate::layout;
use crate::model::{Galaxy, Meta, ScanOptions, ScanProgress};
use crate::scanner;
use crate::ScanState;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

#[tauri::command(async)]
pub fn scan_galaxy(
    app: AppHandle,
    state: State<ScanState>,
    path: String,
    opts: ScanOptions,
) -> Result<Galaxy, String> {
    state.cancel.store(false, Ordering::Relaxed);
    let root = Path::new(&path);

    let scan_start = Instant::now();
    let app_scan = app.clone();
    let result = scanner::scan(root, &opts, &state.cancel, move |files, dirs, cur| {
        let _ = app_scan.emit(
            "scan-progress",
            ScanProgress {
                phase: "scan",
                files_seen: files,
                dirs_seen: dirs,
                current_path: cur.to_string(),
            },
        );
    })?;
    let scan_ms = scan_start.elapsed().as_millis() as u64;

    if state.cancel.load(Ordering::Relaxed) {
        return Err("cancelled".into());
    }

    let _ = app.emit(
        "scan-progress",
        ScanProgress {
            phase: "layout",
            files_seen: result.files_seen,
            dirs_seen: result.dirs_seen,
            current_path: String::new(),
        },
    );

    let mut arena = result.arena;
    let layout_start = Instant::now();
    scanner::aggregate(&mut arena);
    layout::layout(&mut arena);
    let layout_ms = layout_start.elapsed().as_millis() as u64;

    let root_name = root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());

    let meta = Meta {
        root_path: path.clone(),
        root_name,
        file_count: 0,
        dir_count: 0,
        total_bytes: 0,
        scan_ms,
        layout_ms,
        truncated: result.truncated,
        generated_at: now_iso8601(),
        dirs_skipped: result.dirs_skipped,
    };

    Ok(layout::build_galaxy(&arena, meta))
}

#[tauri::command]
pub fn cancel_scan(state: State<ScanState>) {
    state.cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), String> {
    std::process::Command::new("open")
        .arg("-R")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn now_iso8601() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (h, mi, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{mi:02}:{s:02}Z")
}

/// Howard Hinnant's days-from-epoch → civil date (proleptic Gregorian, UTC).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}
