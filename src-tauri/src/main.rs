#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
mod local_probe;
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

#[tauri::command]
async fn open_native_preview(app: tauri::AppHandle, window: WebviewWindow, url: String, width: u32, height: u32, device: String) -> Result<(), String> {
    if window.label() != "main" { return Err("Only the main window can open previews.".into()); }
    let parsed = validate(&url, width, height, &device)?;
    let label = format!("preview-{}", device.to_lowercase());
    let title = format!("RV Native Preview - {device} ({width} x {height})");
    let flexible = resizable(&device);
    if let Some(existing) = app.get_webview_window(&label) {
        if !flexible {
            existing.set_min_size(None::<tauri::LogicalSize<f64>>).map_err(|e| e.to_string())?;
            existing.set_max_size(None::<tauri::LogicalSize<f64>>).map_err(|e| e.to_string())?;
        }
        existing.set_size(tauri::LogicalSize::new(width as f64, height as f64)).map_err(|e| e.to_string())?;
        if !flexible {
            let size = tauri::LogicalSize::new(width as f64, height as f64);
            existing.set_min_size(Some(size)).map_err(|e| e.to_string())?;
            existing.set_max_size(Some(size)).map_err(|e| e.to_string())?;
        }
        existing.set_resizable(flexible).map_err(|e| e.to_string())?;
        existing.set_maximizable(flexible).map_err(|e| e.to_string())?;
        let actual = existing.is_resizable().map_err(|e| e.to_string())?;
        if actual != flexible {
            return Err("Native window resize policy failed".into());
        }
        println!("[RV RUNTIME] Device: {} | Resizable: {}", device, actual);
        existing.set_title(&title).map_err(|e| e.to_string())?;
        existing.navigate(parsed).map_err(|e| e.to_string())?;
        existing.unminimize().map_err(|e| e.to_string())?;
        existing.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let builder = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed))
        .title(title)
        .inner_size(width as f64, height as f64)
        .resizable(flexible)
        .maximizable(flexible)
        .on_navigation(|url| matches!(url.scheme(), "http" | "https"))
        ;
    let builder = if flexible {
        builder
    } else {
        builder
            .min_inner_size(width as f64, height as f64)
            .max_inner_size(width as f64, height as f64)
    };
    let preview = builder.build().map_err(|e| e.to_string())?;

    preview.set_resizable(flexible).map_err(|e| e.to_string())?;
    preview.set_maximizable(flexible).map_err(|e| e.to_string())?;

    let actual = preview.is_resizable().map_err(|e| e.to_string())?;
    if actual != flexible {
        return Err("Native window resize policy failed".into());
    }
    println!("[RV RUNTIME] Device: {} | Resizable: {}", device, actual);
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_native_preview, local_probe::check_local_server, refresh::refresh_native_previews])
        .run(tauri::generate_context!()).expect("RV Preview Studio failed to start");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn fixed_devices() { assert!(!resizable("Mobile")); assert!(!resizable("Tablet")); assert!(resizable("Desktop")); }
    #[test] fn valid_urls() { assert!(validate("http://localhost:5173",393,852,"Mobile").is_ok()); assert!(validate("https://example.com",852,393,"Mobile").is_ok()); }
    #[test] fn invalid_urls() { for url in ["file:///test", "javascript:alert(1)", "https://user:pass@example.com", "invalid"] { assert!(validate(url,393,852,"Mobile").is_err()); } }
    #[test] fn invalid_dimensions() { assert!(validate("https://example.com",0,852,"Mobile").is_err()); assert!(validate("https://example.com",393,3000,"Mobile").is_err()); assert!(validate("https://example.com",393,852,"Other").is_err()); }
}
