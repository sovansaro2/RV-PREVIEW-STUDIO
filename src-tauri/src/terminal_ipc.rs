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

// Bounded multi-session registry with independent output buffers.
// Input is exposed only through the authorized, bounded write command.
use crate::terminal_pty::TerminalSession;
use portable_pty::CommandBuilder;
use std::{io::Read, sync::{Arc, Mutex}, collections::{HashMap, VecDeque}, thread, time::{Duration, Instant}};
use tauri::Manager;

const OUTPUT_LIMIT: usize = 256 * 1024;
const READ_LIMIT: usize = 16 * 1024;
#[derive(Default)]
struct OutputBuffer { bytes: VecDeque<u8>, dropped: u64, eof: bool, error: Option<String> }
#[derive(serde::Serialize)]
pub struct OutputBatch { bytes: Vec<u8>, dropped: u64, eof: bool, error: Option<String> }
impl OutputBuffer {
    fn push(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            if self.bytes.len() == OUTPUT_LIMIT {
                self.bytes.pop_front();
                self.dropped = self.dropped.saturating_add(1);
            }
            self.bytes.push_back(byte);
        }
    }
    fn drain(&mut self) -> OutputBatch {
        let n = self.bytes.len().min(READ_LIMIT);
        OutputBatch { bytes: self.bytes.drain(..n).collect(), dropped: std::mem::take(&mut self.dropped), eof: self.eof && self.bytes.is_empty(), error: self.error.clone() }
    }
}
struct Active {
    session: TerminalSession,
    reader: thread::JoinHandle<()>,
    output: Arc<Mutex<OutputBuffer>>,
}
#[derive(Default)]
struct Registry { active: HashMap<String, Arc<Mutex<Option<Active>>>>, next: u64, shutting_down: bool }
const SESSION_LIMIT: usize = 2;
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
    { let mut command = CommandBuilder::new("powershell.exe"); command.args(["-NoLogo", "-NoProfile", "-NoExit", "-Command",
        "[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding"]); command }
    #[cfg(not(windows))]
    { let mut command = CommandBuilder::new("/bin/zsh"); command.arg("-f"); command }
}
type SessionSlot = Arc<Mutex<Option<Active>>>;
fn lookup(reg: &Registry, id: &str) -> Result<SessionSlot, String> {
    reg.active.get(id).cloned().ok_or_else(|| "Unknown terminal session.".into())
}
fn get_slot(state: &TerminalState, id: &str) -> Result<SessionSlot, String> {
    let reg = state.0.lock().map_err(|_| "Terminal registry unavailable.".to_string())?;
    if reg.shutting_down { return Err("Terminal is shutting down.".into()); }
    lookup(&reg, id)
}
fn close_slot(state: &TerminalState, id: &str, slot: SessionSlot) -> Result<u32, String> {
    let mut guard = slot.lock().map_err(|_| "Terminal session unavailable.".to_string())?;
    let status = guard.as_mut().ok_or_else(|| "Unknown terminal session.".to_string())?.session.terminate(Duration::from_secs(10))?;
    let active = guard.take().expect("active session checked");
    drop(active.session);
    let deadline = Instant::now() + Duration::from_secs(5);
    while !active.reader.is_finished() && Instant::now() < deadline { thread::sleep(Duration::from_millis(20)); }
    let cleanup = if !active.reader.is_finished() { Err("Terminal reader cleanup timed out.".to_string()) }
        else { active.reader.join().map_err(|_| "Terminal reader failed.".to_string()) };
    let mut reg = state.0.lock().map_err(|_| "Terminal registry unavailable.".to_string())?;
    if reg.active.get(id).is_some_and(|current| Arc::ptr_eq(current, &slot)) { reg.active.remove(id); }
    cleanup?;
    Ok(status.exit_code())
}
async fn operate<T: Send + 'static>(app: tauri::AppHandle, f: impl FnOnce(&mut Registry) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<TerminalState>();
        let mut reg = state.0.lock().map_err(|_| "Terminal registry unavailable.".to_string())?;
        if reg.shutting_down { return Err("Terminal is shutting down.".into()); }
        f(&mut reg)
    }).await.map_err(|e| e.to_string())?
}
async fn operate_session<T: Send + 'static>(app: tauri::AppHandle, id: String, f: impl FnOnce(&mut Active) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<TerminalState>();
        let slot = get_slot(&state, &id)?;
        let mut guard = slot.lock().map_err(|_| "Terminal session unavailable.".to_string())?;
        f(guard.as_mut().ok_or_else(|| "Unknown terminal session.".to_string())?)
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn terminal_create(window: tauri::WebviewWindow, app: tauri::AppHandle, rows: u16, cols: u16) -> Result<String, String> {
    authorize(&window)?;
    validate_dimensions(rows, cols)?;
    operate(app, move |reg| {
        if reg.active.len() >= SESSION_LIMIT { return Err("Terminal session limit reached (2).".into()); }
        reg.next = reg.next.checked_add(1).ok_or_else(|| "Session identifiers exhausted.".to_string())?;
        let id = format!("terminal-{}", reg.next);
        let (session, mut reader) = TerminalSession::spawn(shell(), rows, cols)?;
        let output = Arc::new(Mutex::new(OutputBuffer::default()));
        let target = Arc::clone(&output);
        let reader = thread::Builder::new().name("rv-terminal-output".into()).spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                let result = reader.read(&mut buf);
                let Ok(mut output) = target.lock() else { break; };
                match result {
                    Ok(0) => { output.eof = true; break; }
                    Ok(n) => output.push(&buf[..n]),
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(e) => { output.error = Some(e.to_string()); output.eof = true; break; }
                }
            }
        }).map_err(|e| e.to_string())?;
        reg.active.insert(id.clone(), Arc::new(Mutex::new(Some(Active { session, reader, output }))));
        Ok(id)
    }).await
}
#[tauri::command]
pub async fn terminal_status(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String) -> Result<Option<u32>, String> {
    authorize(&window)?;
    operate_session(app, session_id, |active| Ok(active.session.try_wait()?.map(|status| status.exit_code()))).await
}
#[tauri::command]
pub async fn terminal_resize(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String, rows: u16, cols: u16) -> Result<(), String> {
    authorize(&window)?;
    validate_dimensions(rows, cols)?;
    operate_session(app, session_id, move |active| {
        if active.session.try_wait()?.is_some() { return Err("Terminal shell has exited.".into()); }
        active.session.resize(rows, cols)
    }).await
}
#[tauri::command]
pub async fn terminal_close(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String) -> Result<u32, String> {
    authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<TerminalState>();
        let slot = get_slot(&state, &session_id)?;
        close_slot(&state, &session_id, slot)
    }).await.map_err(|e| e.to_string())?
}
// Normal shutdown only. Full descendant/crash containment remains T07.
pub fn shutdown(app: &tauri::AppHandle) {
    let state = app.state::<TerminalState>();
    let slots = match state.0.lock() {
        Ok(mut reg) => {
            reg.shutting_down = true;
            reg.active.iter().map(|(id, slot)| (id.clone(), Arc::clone(slot))).collect::<Vec<_>>()
        }
        Err(_) => return,
    };
    for (id, slot) in slots {
        if let Err(err) = close_slot(&state, &id, slot) { eprintln!("Terminal shutdown: {err}"); }
    }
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
        assert!(lookup(&Registry::default(), "terminal-1").is_err());
    }
}

// Polling delivers raw bytes, not independently decoded UTF-8 chunks.
#[tauri::command]
pub async fn terminal_read(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String) -> Result<OutputBatch, String> {
    authorize(&window)?;
    operate_session(app, session_id, move |active| {
        let mut output = active.output.lock().map_err(|_| "Terminal output unavailable.".to_string())?;
        Ok(output.drain())
    }).await
}
#[cfg(test)]
mod output_tests {
    use super::*;
    #[test]
    fn output_preserves_raw_bytes_and_order() {
        let mut b = OutputBuffer::default();
        let data = "ខ្មែរ 🌿\x1b[6n".as_bytes();
        for chunk in data.chunks(2) { b.push(chunk); }
        assert_eq!(b.drain().bytes, data);
        assert!(b.drain().bytes.is_empty());
    }
    #[test]
    fn output_is_bounded_and_reports_loss() {
        let mut b = OutputBuffer::default();
        b.push(&vec![1; OUTPUT_LIMIT]); b.push(&[2,3]);
        assert_eq!(b.bytes.len(), OUTPUT_LIMIT);
        let first = b.drain(); assert_eq!(first.dropped, 2); assert_eq!(first.bytes.len(), READ_LIMIT);
        let mut last = first.bytes;
        while !b.bytes.is_empty() { let next = b.drain(); assert_eq!(next.dropped, 0); last.extend(next.bytes); }
        assert_eq!(&last[OUTPUT_LIMIT-2..], &[2,3]);
    }
    #[test]
    fn eof_waits_for_pending_bytes() {
        let mut b = OutputBuffer::default(); b.push(&vec![7; READ_LIMIT+1]); b.eof = true;
        assert!(!b.drain().eof); assert!(b.drain().eof);
    }
}

const INPUT_LIMIT: usize = 4096;
fn validate_input(bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() > INPUT_LIMIT {
        return Err("Terminal input must contain 1 to 4096 bytes.".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn terminal_write(window: tauri::WebviewWindow, app: tauri::AppHandle, session_id: String, bytes: Vec<u8>) -> Result<(), String> {
    authorize(&window)?;
    validate_input(&bytes)?;
    operate_session(app, session_id, move |active| active.session.write_input(&bytes)).await
}
#[cfg(test)]
mod input_tests {
    use super::*;
    #[test]
    fn input_size_bounded() {
        assert!(validate_input(&[]).is_err());
        assert!(validate_input(&vec![0; INPUT_LIMIT + 1]).is_err());
        assert!(validate_input(&vec![0; INPUT_LIMIT]).is_ok());
        assert!(validate_input(b"\x1b[1;1R").is_ok());
        assert!(validate_input("ខ្មែរ".as_bytes()).is_ok());
    }
}
