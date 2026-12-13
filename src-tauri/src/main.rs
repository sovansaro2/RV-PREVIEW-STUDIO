#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    tauri::Builder::default().run(tauri::generate_context!()).expect("RV Preview Studio failed to start");
}
