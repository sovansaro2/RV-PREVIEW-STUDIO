use tauri::{Manager, WebviewWindow};
#[tauri::command]
pub async fn refresh_native_previews(app: tauri::AppHandle, window: WebviewWindow) -> Result<usize, String> {
    if window.label() != "main" { return Err("Only the main window can refresh previews.".into()); }
    let mut count = 0;
    let mut errors = Vec::new();
    for label in ["preview-mobile", "preview-tablet", "preview-desktop"] {
        if let Some(preview) = app.get_webview_window(label) {
            match preview.reload() {
                Ok(()) => count += 1,
                Err(e) => errors.push(format!("{label}: {e}")),
            }
        }
    }
    if errors.is_empty() { Ok(count) } else { Err(format!("Refresh failed: {}", errors.join("; "))) }
}
