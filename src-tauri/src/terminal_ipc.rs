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

// One experimental session. Output is drained, not delivered to the UI yet.
// No arbitrary shell input is exposed until the real-time renderer is connected.
use crate::terminal_pty::TerminalSession;
use portable_pty::CommandBuilder;
use std::{io::Read, sync::Mutex, thread, time::{Duration, Instant}};
use tauri::Manager;

struct Active {
    id: String,
    session: TerminalSession,
    reader: thread::JoinHandle<()>,
}
#[derive(Default)]
struct Registry { active: Option<Active>, next: u64, shutting_down: bool }
#[derive(Default)]
pub struct TerminalState(Mutex<Registry>);

fn trusted_origin(scheme: &str, host: Option<&str>, port: Option<u16>) -> bool {
    if cfg!(debug_assertions) && scheme == "http" && host == Some("127.0.0.1") && port == Some(1420) { return true; }
    if cfg!(windows) { scheme == "http" && host == Some("tauri.localhost") && port.is_none() }
    else { scheme == "tauri" && host == Some("localhost") && port.is_none() }
}
fn authorize(window: &tauri::WebviewWindow) -> Result<(), String> {
    require_main(window.label())?;
    let url = window.url().map_err(|e| e.to_string())?;
    if !trusted_origin(url.scheme(), url.host_str(), url.port()) || !url.username().is_empty() || url.password().is_some() {
        return Err("Terminal IPC requires the local app origin.".into());
    }
    Ok(())
}
fn shell() -> CommandBuilder {
    #[cfg(windows)]
    { let mut command = CommandBuilder::new("powershell.exe"); command.args(["-NoLogo", "-NoProfile"]); command }
    #[cfg(not(windows))]
    { let mut command = CommandBuilder::new("/bin/zsh"); command.arg("-f"); command }
}
fn active_mut<'a>(reg: &'a mut Registry, id: &str) -> Result<&'a mut Active, String> {
    reg.active.as_mut().filter(|a| a.id == id).ok_or_else(|| "Unknown terminal session.".into())
}
fn close_active(reg: &mut Registry, id: &str) -> Result<u32, String> {
    let status = active_mut(reg, id)?.session.terminate(Duration::from_secs(10))?;
    let active = reg.active.take().expect("active session checked");
    drop(active.session);
    let deadline = Instant::now() + Duration::from_secs(5);
    while !active.reader.is_finished() && Instant::now() < deadline { thread::sleep(Duration::from_millis(20)); }
    if !active.reader.is_finished() { return Err("Terminal reader cleanup timed out.".into()); }
    active.reader.join().map_err(|_| "Terminal reader failed.".to_string())?;
    Ok(status.exit_code())
}
async fn operate<T: Send + 'static>(app: tauri::AppHandle, f: impl FnOnce(&mut Registry) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<TerminalState>();
        let mut reg = state.0.try_lock().map_err(|_| "Terminal session busy or unavailable.".to_string())?;
        if reg.shutting_down { return Err("Terminal is shutting down.".into()); }
        f(&mut reg)
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn terminal_create(window: tauri::WebviewWindow, app: tauri::AppHandle, rows: u16, cols: u16) -> Result<String, String> {
    authorize(&window)?;
    validate_dimensions(rows, cols)?;
    operate(app, move |reg| {
        if reg.active.is_some() { return Err("A terminal session already exists.".into()); }
        reg.next = reg.next.checked_add(1).ok_or_else(|| "Session identifiers exhausted.".to_string())?;
        let id = format!("terminal-{}", reg.next);
        let (session, mut reader) = TerminalSession::spawn(shell(), rows, cols)?;
        let reader = thread::Builder::new().name("rv-terminal-drain".into()).spawn(move || {
            let mut buf = [0u8; 4096];
            while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
        }).map_err(|e| e.to_string())?;
        reg.active = Some(Active { id: id.clone(), session, reader });
        Ok(id)
    }).await
}
#[tauri::command]
pub async fn terminal_status(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String) -> Result<Option<u32>, String> {
    authorize(&window)?;
    operate(app, move |reg| Ok(active_mut(reg, &session_id)?.session.try_wait()?.map(|status| status.exit_code()))).await
}
#[tauri::command]
pub async fn terminal_resize(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String, rows: u16, cols: u16) -> Result<(), String> {
    authorize(&window)?;
    validate_dimensions(rows, cols)?;
    operate(app, move |reg| {
        let active = active_mut(reg, &session_id)?;
        if active.session.try_wait()?.is_some() { return Err("Terminal shell has exited.".into()); }
        active.session.resize(rows, cols)
    }).await
}
#[tauri::command]
pub async fn terminal_close(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String) -> Result<u32, String> {
    authorize(&window)?;
    operate(app, move |reg| close_active(reg, &session_id)).await
}
// Normal shutdown only. Full descendant/crash containment remains T07.
pub fn shutdown(app: &tauri::AppHandle) {
    let state = app.state::<TerminalState>();
    if let Ok(mut reg) = state.0.lock() {
        reg.shutting_down = true;
        if let Some(id) = reg.active.as_ref().map(|a| a.id.clone()) {
            if let Err(err) = close_active(&mut reg, &id) { eprintln!("Terminal shutdown: {err}"); }
        }
    };
}
#[cfg(test)]
mod session_tests {
    use super::*;
    #[test]
    fn origin_rejects_external_sites() {
        assert!(!trusted_origin("https", Some("example.com"), None));
        assert!(!trusted_origin("http", Some("127.0.0.1"), Some(5173)));
        assert!(!trusted_origin("http", Some("tauri.localhost.example.com"), None));
        if cfg!(debug_assertions) { assert!(trusted_origin("http", Some("127.0.0.1"), Some(1420))); }
        if cfg!(windows) { assert!(trusted_origin("http", Some("tauri.localhost"), None)); }
        else { assert!(trusted_origin("tauri", Some("localhost"), None)); }
    }
    #[test]
    fn unknown_session_rejected() {
        assert!(active_mut(&mut Registry::default(), "terminal-1").is_err());
    }
}
