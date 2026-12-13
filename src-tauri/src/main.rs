#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
mod local_probe;
mod dev_server;
mod screenshot;
mod refresh;

fn validate(url: &str, width: u32, height: u32, device: &str) -> Result<tauri::Url, String> {
    let parsed = url.parse::<tauri::Url>().map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Only HTTP(S) URLs without credentials are supported.".into());
    }
    if !(200..=2560).contains(&width) || !(200..=2560).contains(&height) || !matches!(device, "Mobile" | "Tablet" | "Desktop") {
        return Err("Invalid viewport.".into());
    }
    Ok(parsed)
}
fn resizable(device: &str) -> bool { device == "Desktop" }

mod native_fit;
mod split_layout;
#[tauri::command]
async fn open_native_preview(app: tauri::AppHandle, window: WebviewWindow, url: String, width: u32, height: u32, device: String) -> Result<(), String> {
    if window.label() != "main" { return Err("Only the main window can open previews.".into()); }
    open_preview(&app, &window, &url, width, height, &device, None)
}

#[tauri::command]
async fn open_native_split(app: tauri::AppHandle, window: WebviewWindow, url: String, width: u32, height: u32) -> Result<(), String> {
    if window.label() != "main" { return Err("Only the main window can open previews.".into()); }
    validate(&url, width, height, "Mobile")?;
    let monitor = window.current_monitor().map_err(|e| e.to_string())?.ok_or("Monitor unavailable")?;
    let dpi = monitor.scale_factor();
    let area = monitor.work_area();
    let (left, right) = split_layout::slots(area.size.width)?;
    // Preflight both fits before changing any windows.
    native_fit::fit(1920,1080,left as f64/dpi,area.size.height as f64/dpi)?;
    native_fit::fit(width,height,right as f64/dpi,area.size.height as f64/dpi)?;
    open_preview(&app,&window,&url,1920,1080,"Desktop",Some(false))?;
    open_preview(&app,&window,&url,width,height,"Mobile",Some(true))
        .map_err(|e| format!("Desktop opened, mobile preview failed: {e}"))?;
    println!("[RV SPLIT] Both native window requests completed; page rendering not verified");
    Ok(())
}

fn open_preview(app: &tauri::AppHandle, window: &WebviewWindow, url: &str, width: u32, height: u32, device: &str, slot: Option<bool>) -> Result<(), String> {
    let parsed = validate(url, width, height, device)?;
    let label = format!("preview-{}", device.to_lowercase());
    let flexible = resizable(device);
    let existing = app.get_webview_window(&label);
    let monitor = match (slot, existing.as_ref()) { (None, Some(p)) => p.current_monitor(), _ => window.current_monitor() }.map_err(|e| e.to_string())?.ok_or("Monitor unavailable")?;
    let dpi = monitor.scale_factor();
    let area = monitor.work_area();
    let (offset, slot_width) = match slot {
        None => (0, area.size.width),
        Some(right) => { let (l,r) = split_layout::slots(area.size.width)?; if right { (l,r) } else { (0,l) } }
    };
    let (w,h,zoom) = native_fit::fit(width,height,slot_width as f64 / dpi,area.size.height as f64 / dpi)?;
    let title = format!("RV Native Preview - {device} ({width} x {height}) - Fit {:.0}%",zoom*100.0);
    let size = tauri::LogicalSize::new(w,h);
    let preview = if let Some(p) = existing {
        p.unminimize().map_err(|e| e.to_string())?;
        if p.is_maximized().map_err(|e| e.to_string())? { p.unmaximize().map_err(|e| e.to_string())?; }
        p.set_min_size(None::<tauri::LogicalSize<f64>>).map_err(|e| e.to_string())?;
        p.set_max_size(None::<tauri::LogicalSize<f64>>).map_err(|e| e.to_string())?;
        p.set_size(size).map_err(|e| e.to_string())?;
        p.set_title(&title).map_err(|e| e.to_string())?;
        p.navigate(parsed).map_err(|e| e.to_string())?;
        p
    } else {
        WebviewWindowBuilder::new(app, label, WebviewUrl::External(parsed))
            .title(title).inner_size(w,h).visible(false)
            .resizable(flexible).maximizable(flexible)
            .on_navigation(|url| matches!(url.scheme(), "http" | "https"))
            .build().map_err(|e| e.to_string())?
    };
    if !flexible {
        preview.set_min_size(Some(size)).map_err(|e| e.to_string())?;
        preview.set_max_size(Some(size)).map_err(|e| e.to_string())?;
    }
    preview.set_resizable(flexible).map_err(|e| e.to_string())?;
    preview.set_maximizable(flexible).map_err(|e| e.to_string())?;
    preview.set_zoom(zoom).map_err(|e| e.to_string())?;
    let actual = preview.is_resizable().map_err(|e| e.to_string())?;
    if actual != flexible { return Err("Native window resize policy failed".into()); }
    let outer = preview.outer_size().map_err(|e| e.to_string())?;
    let x = area.position.x + offset as i32 + (slot_width.saturating_sub(outer.width)/2) as i32;
    let y = area.position.y + (area.size.height.saturating_sub(outer.height)/2) as i32;
    preview.set_position(tauri::PhysicalPosition::new(x,y)).map_err(|e| e.to_string())?;
    preview.show().map_err(|e| e.to_string())?;
    preview.set_focus().map_err(|e| e.to_string())?;
    println!("[RV FIT] Device: {device} | Target: {width}x{height} | Logical window: {w:.1}x{h:.1} | Zoom: {zoom:.3} | Resizable: {actual}");
    Ok(())
}

fn main() {
    tauri::Builder::default().plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![open_native_preview, open_native_split, local_probe::check_local_server, refresh::refresh_native_previews, dev_server::start_dev_server, dev_server::stop_dev_server, dev_server::dev_server_status, screenshot::capture_preview_png, terminal_ipc::terminal_ipc_probe, terminal_ipc::terminal_create, terminal_ipc::terminal_status, terminal_ipc::terminal_resize, terminal_ipc::terminal_close, terminal_ipc::terminal_read, terminal_ipc::terminal_write])
        .manage(dev_server::ServerState::default()).manage(terminal_ipc::TerminalState::default()).build(tauri::generate_context!()).expect("RV Preview Studio failed to start").run(|app, event| { if matches!(event, tauri::RunEvent::Exit) { terminal_ipc::shutdown(app); let _ = dev_server::stop(app); } });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn fixed_devices() { assert!(!resizable("Mobile")); assert!(!resizable("Tablet")); assert!(resizable("Desktop")); }
    #[test] fn valid_urls() { assert!(validate("http://localhost:5173",393,852,"Mobile").is_ok()); assert!(validate("https://example.com",852,393,"Mobile").is_ok()); }
    #[test] fn invalid_urls() { for url in ["file:///test", "javascript:alert(1)", "https://user:pass@example.com", "invalid"] { assert!(validate(url,393,852,"Mobile").is_err()); } }
    #[test] fn invalid_dimensions() { assert!(validate("https://example.com",0,852,"Mobile").is_err()); assert!(validate("https://example.com",393,3000,"Mobile").is_err()); assert!(validate("https://example.com",393,852,"Other").is_err()); }
}

mod terminal_pty;

mod terminal_ipc;
