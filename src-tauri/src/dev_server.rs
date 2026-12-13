use std::{path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::Mutex, net::{TcpListener, TcpStream, SocketAddr}, time::{Duration, Instant}, thread};

#[derive(Default)]
pub struct ServerState(Mutex<Option<Running>>);
struct Running { child: Child, port: u16 }
impl Drop for Running {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            #[cfg(windows)]
            { use std::os::windows::process::CommandExt; let _ = Command::new("taskkill.exe").args(["/PID", &self.child.id().to_string(), "/T", "/F"]).creation_flags(0x08000000).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
            #[cfg(unix)]
            { let _ = Command::new("/bin/kill").args(["-TERM", "--", &format!("-{}", self.child.id())]).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}
fn vite_entry(root: &Path) -> Result<PathBuf, String> {
    if !root.join("package.json").is_file() { return Err("Select a project containing package.json.".into()); }
    let entry = root.join("node_modules/vite/bin/vite.js");
    if !entry.is_file() { return Err("Vite is not installed in this project. Run npm install in its folder first.".into()); }
    Ok(entry)
}
fn start(root: &Path) -> Result<Running, String> {
    let root = std::path::absolute(root).map_err(|e| e.to_string())?;
    let entry = vite_entry(&root)?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    drop(listener);
    let mut cmd = Command::new("node");
    cmd.arg(entry).args(["--host", "127.0.0.1", "--port", &port.to_string(), "--strictPort"]).current_dir(root).stdin(Stdio::null()).stdout(Stdio::inherit()).stderr(Stdio::inherit());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x08000000); }
    #[cfg(unix)] { use std::os::unix::process::CommandExt; cmd.process_group(0); }
    let child = cmd.spawn().map_err(|e| format!("Cannot launch Node.js: {e}"))?;
    let mut running = Running { child, port };
    let deadline = Instant::now() + Duration::from_secs(30);
    let addr = SocketAddr::from(([127,0,0,1], port));
    while Instant::now() < deadline {
        if let Some(status) = running.child.try_wait().map_err(|e| e.to_string())? { return Err(format!("Vite exited ({status}). Check the project in Terminal.")); }
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() { return Ok(running); }
        thread::sleep(Duration::from_millis(150));
    }
    Err("Vite startup timed out. Check the project in Terminal.".into())
}
#[tauri::command]
pub async fn start_dev_server(app: tauri::AppHandle, window: tauri::WebviewWindow, folder: String) -> Result<String,String> {
    require_main(window.label())?;
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ServerState>();
        let mut slot = state.0.lock().map_err(|_| "Server state unavailable".to_string())?;
        if let Some(r) = slot.as_mut() { if r.child.try_wait().map_err(|e| e.to_string())?.is_none() { return Err("Stop the current server first.".into()); } }
        *slot = None;
        let r = start(Path::new(&folder))?;
        let url = format!("http://127.0.0.1:{}", r.port);
        *slot = Some(r); Ok(url)
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn stop_dev_server(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(),String> {
    require_main(window.label())?;
    tauri::async_runtime::spawn_blocking(move || stop(&app)).await.map_err(|e| e.to_string())?
}
pub fn stop(app: &tauri::AppHandle) -> Result<(),String> {
    use tauri::Manager;
    let state = app.state::<ServerState>();
    let mut slot = state.0.lock().map_err(|_| "Server state unavailable".to_string())?;
    *slot = None; Ok(())
}
#[tauri::command]
pub fn dev_server_status(state: tauri::State<'_,ServerState>, window: tauri::WebviewWindow) -> Result<bool,String> {
    require_main(window.label())?;
    let mut slot = state.0.try_lock().map_err(|_| "Server busy".to_string())?;
    if let Some(r) = slot.as_mut() { if r.child.try_wait().map_err(|e| e.to_string())?.is_none() { return Ok(true); } }
    *slot = None; Ok(false)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn missing_project_rejected() { assert!(vite_entry(Path::new("__rv_missing_project__")).is_err()); }
    #[test] fn actual_vite_lifecycle() {
        use std::io::{Read,Write};
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let r = start(root).expect("start installed Vite");
        let addr = SocketAddr::from(([127,0,0,1],r.port));
        let mut stream = TcpStream::connect(addr).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        stream.write_all(b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").unwrap();
        let mut response = String::new(); stream.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        drop(stream); drop(r);
        assert!(TcpStream::connect_timeout(&addr,Duration::from_millis(500)).is_err());
    }
}


fn require_main(label: &str) -> Result<(), String> {
    if label == "main" { Ok(()) } else { Err("Only the main window can manage the development server.".into()) }
}
#[cfg(test)]
mod permission_tests {
    use super::require_main;
    #[test]
    fn main_window_only() {
        assert!(require_main("main").is_ok());
        for label in ["preview-mobile", "preview-tablet", "preview-desktop", "", "main-other"] {
            assert!(require_main(label).is_err(), "Unexpected permission for {label}");
        }
    }
}
