use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

fn reachable(addresses: &[SocketAddr]) -> bool {
    addresses.iter().any(|addr| TcpStream::connect_timeout(addr, Duration::from_millis(800)).is_ok())
}

#[tauri::command]
pub async fn check_local_server(window: tauri::WebviewWindow, url: String) -> Result<String, String> {
    if window.label() != "main" { return Err("Only the main window can check servers.".into()); }
    let parsed = url.parse::<tauri::Url>().map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || !parsed.username().is_empty() || parsed.password().is_some() { return Err("Invalid URL".into()); }
    let port = parsed.port_or_known_default().ok_or("Invalid port")?;
    let addresses = match parsed.host_str() {
        Some("localhost") => vec![SocketAddr::from(([127,0,0,1],port)), SocketAddr::from(([0,0,0,0,0,0,0,1],port))],
        Some("127.0.0.1") => vec![SocketAddr::from(([127,0,0,1],port))],
        Some("[::1]") => vec![SocketAddr::from(([0,0,0,0,0,0,0,1],port))],
        _ => return Ok("unchecked".into()),
    };
    if reachable(&addresses) { Ok("reachable".into()) } else { Err(format!("Local server is not reachable on port {port}. Start your project server and try again.")) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn local_listener_reachable() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        assert!(reachable(&[listener.local_addr().unwrap()]));
    }
    #[test] fn no_addresses_unreachable() { assert!(!reachable(&[])); }
}
