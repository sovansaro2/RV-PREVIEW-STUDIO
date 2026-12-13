// Permission and validation probe only; no shell is created by this command.
fn require_main(label: &str) -> Result<(), String> {
    if label == "main" { Ok(()) } else { Err("Terminal IPC is restricted to the main window.".into()) }
}

fn validate_dimensions(rows: u16, cols: u16) -> Result<(), String> {
    if (1..=500).contains(&rows) && (1..=500).contains(&cols) { Ok(()) }
    else { Err("Terminal dimensions must be between 1 and 500.".into()) }
}

#[tauri::command]
pub fn terminal_ipc_probe(window: tauri::WebviewWindow, rows: u16, cols: u16) -> Result<bool, String> {
    require_main(window.label())?;
    validate_dimensions(rows, cols)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn terminal_main_only() {
        assert!(require_main("main").is_ok());
        for label in ["preview-mobile", "preview-tablet", "preview-desktop", "", "main-other"] {
            assert!(require_main(label).is_err());
        }
    }
    #[test]
    fn terminal_dimensions_validated() {
        for (r,c) in [(1,1),(24,80),(500,500)] { assert!(validate_dimensions(r,c).is_ok()); }
        for (r,c) in [(0,80),(24,0),(501,80),(24,501),(u16::MAX,80)] { assert!(validate_dimensions(r,c).is_err()); }
    }
}
