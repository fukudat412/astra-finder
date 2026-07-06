pub mod category;
mod commands;
pub mod layout;
pub mod model;
pub mod mst;
pub mod scanner;

use std::sync::atomic::AtomicBool;

/// Shared scan state: a cancel flag flipped by `cancel_scan` and polled by the
/// walker (DESIGN §2.1).
pub struct ScanState {
    pub cancel: AtomicBool,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(ScanState {
            cancel: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_galaxy,
            commands::cancel_scan,
            commands::reveal_in_finder,
            commands::open_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
