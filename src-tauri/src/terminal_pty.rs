//! Native PTY allocation and shell byte streams. No IPC is exposed.
#![allow(dead_code)]

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtyPair, PtySize};
use std::io::{Read, Write};
use std::time::{Duration, Instant};

fn validated_size(rows: u16, cols: u16) -> Result<PtySize, String> {
    if !(1..=500).contains(&rows) || !(1..=500).contains(&cols) {
        return Err("Terminal dimensions must be between 1 and 500.".into());
    }
    Ok(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
}

pub(crate) fn open_terminal(rows: u16, cols: u16) -> Result<PtyPair, String> {
    native_pty_system()
        .openpty(validated_size(rows, cols)?)
        .map_err(|err| format!("Could not open native terminal: {err}"))
}

/// Internal shell session. Full process-tree cleanup is a later phase.
pub(crate) struct TerminalSession {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    exit_status: Option<portable_pty::ExitStatus>,
}

impl TerminalSession {
    pub(crate) fn spawn(command: CommandBuilder, rows: u16, cols: u16)
        -> Result<(Self, Box<dyn Read + Send>), String>
    {
        let pair = open_terminal(rows, cols)?;
        let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let child = pair.slave.spawn_command(command).map_err(|e| e.to_string())?;
        drop(pair.slave);
        Ok((Self { writer, master: pair.master, child, exit_status: None }, reader))
    }

    pub(crate) fn write_input(&mut self, bytes: &[u8]) -> Result<(), String> {
        if self.try_wait()?.is_some() { return Err("Terminal shell has exited.".into()); }
        self.writer.write_all(bytes).and_then(|_| self.writer.flush())
            .map_err(|e| e.to_string())
    }

    pub(crate) fn resize(&self, rows: u16, cols: u16) -> Result<(), String> {
        self.master.resize(validated_size(rows, cols)?)
            .map_err(|e| format!("Could not resize terminal: {e}"))
    }

    pub(crate) fn size(&self) -> Result<PtySize, String> {
        self.master.get_size().map_err(|e| e.to_string())
    }

    pub(crate) fn try_wait(&mut self) -> Result<Option<portable_pty::ExitStatus>, String> {
        if self.exit_status.is_none() {
            self.exit_status = self.child.try_wait().map_err(|e| e.to_string())?;
        }
        Ok(self.exit_status.clone())
    }

    /// Poll without blocking on Child::wait. The reader must drain concurrently.
    pub(crate) fn wait_for_exit(&mut self, timeout: Duration) -> Result<Option<portable_pty::ExitStatus>, String> {
        let start = Instant::now();
        loop {
            if let Some(status) = self.try_wait()? { return Ok(Some(status)); }
            let remaining = timeout.saturating_sub(start.elapsed());
            if remaining.is_zero() { return Ok(None); }
            std::thread::sleep(remaining.min(Duration::from_millis(20)));
        }
    }

    /// Terminate the owned shell, not arbitrary processes or its entire tree.
    pub(crate) fn terminate(&mut self, timeout: Duration) -> Result<portable_pty::ExitStatus, String> {
        if let Some(status) = self.try_wait()? { return Ok(status); }
        if let Err(err) = self.child.kill() {
            if let Some(status) = self.try_wait()? { return Ok(status); }
            return Err(format!("Could not terminate shell: {err}"));
        }
        self.wait_for_exit(timeout)?.ok_or_else(|| "Shell termination timed out.".into())
    }
}

impl TerminalSession {
    /// Close this owned shell and release PTY handles. The caller must drain output
    /// concurrently. A successful result confirms direct shell exit only.
    pub(crate) fn close(mut self, timeout: Duration) -> Result<portable_pty::ExitStatus, String> {
        self.terminate(timeout)
    }
}

impl Drop for TerminalSession {
    fn drop(&mut self) {
        if !matches!(self.try_wait(), Ok(Some(_))) {
            // Reap the owned shell after requesting termination. This is best effort;
            // descendant containment and app-wide shutdown are separate concerns.
            let _ = self.terminate(Duration::from_secs(2));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_dimensions_rejected() {
        for (rows, cols) in [(0, 80), (24, 0), (501, 80), (24, 501)] {
            assert!(open_terminal(rows, cols).is_err());
        }
    }

    #[test]
    fn native_pty_opens() {
        let pair = open_terminal(24, 80).expect("native PTY allocation");
        let size = pair.master.get_size().expect("PTY dimensions");
        assert_eq!((size.rows, size.cols), (24, 80));
        drop(pair);
    }

    #[test]
    fn native_pty_resizes() {
        let pair = open_terminal(24, 80).expect("native PTY allocation");
        for (rows, cols) in [(40, 120), (12, 60), (24, 80)] {
            pair.master.resize(validated_size(rows, cols).unwrap()).expect("native resize");
            let size = pair.master.get_size().expect("PTY dimensions after resize");
            assert_eq!((size.rows, size.cols), (rows, cols));
        }
    }

    #[test]
    fn resize_dimensions_rejected() {
        for (rows, cols) in [(0, 80), (24, 0), (501, 80), (24, 501)] {
            assert!(validated_size(rows, cols).is_err());
        }
    }

    #[test]
    fn shell_input_output_roundtrip() {
        use std::{sync::mpsc, thread, time::{Duration, Instant}};
        #[cfg(windows)]
        let command = {
            let mut cmd = CommandBuilder::new("powershell.exe");
            cmd.args(["-NoLogo", "-NoProfile"]);
            cmd
        };
        #[cfg(not(windows))]
        let command = {
            let mut cmd = CommandBuilder::new("/bin/sh");
            cmd.args(["-c", "printf 'RV_PTY_READY\\n'; IFS= read -r line; printf 'RV_PTY_%s\\n' \"$line\""]);
            cmd
        };
        let (mut session, mut reader) = TerminalSession::spawn(command, 24, 80)
            .expect("shell spawn");
        let (tx, rx) = mpsc::channel();
        let reader_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Err(err) => { eprintln!("PTY read error: {err}"); break; },
                    Ok(n) => if tx.send(buf[..n].to_vec()).is_err() { break; },
                }
            }
        });
        // Interactive Windows PowerShell: do not depend on a startup marker from
        // a separate -Command script. Echo cannot contain the assembled marker.
        let deadline = Instant::now() + Duration::from_secs(45);
        let mut output = Vec::new();
        let marker = b"RV_PTY_OUTPUT_OK";
        #[cfg(windows)]
        {
            let start = Instant::now();
            let mut sent = false;
            let mut scan = 0usize;
            while !output.windows(marker.len()).any(|w| w == marker) {
                if Instant::now() >= deadline {
                    panic!("PowerShell output timeout; raw output: {:?}", String::from_utf8_lossy(&output));
                }
                if let Some(status) = session.try_wait().expect("shell status") {
                    panic!("PowerShell exited early: {status:?}; raw output: {:?}", String::from_utf8_lossy(&output));
                }
                match rx.recv_timeout(Duration::from_millis(100)) {
                    Ok(chunk) => output.extend(chunk),
                    Err(mpsc::RecvTimeoutError::Timeout) => {},
                    Err(err) => panic!("PTY reader disconnected: {err}; raw output: {:?}", String::from_utf8_lossy(&output)),
                }
                // ConPTY can request the initial cursor position before emitting
                // a prompt. This headless test starts with a blank 80x24 screen.
                while scan + 4 <= output.len() {
                    if &output[scan..scan + 4] == b"\x1b[6n" {
                        session.write_input(b"\x1b[1;1R").expect("cursor position response");
                        eprintln!("Answered ConPTY cursor position request");
                        scan += 4;
                    } else { scan += 1; }
                }
                if !sent && start.elapsed() >= Duration::from_secs(3) {
                    session.write_input(b"[Console]::WriteLine(('RV_PTY_' + 'OUTPUT_OK'))\r").expect("PTY input");
                    sent = true;
                }
                assert!(output.len() <= 256 * 1024, "unexpected excessive output");
            }
            session.resize(32, 100).expect("live session resize");
            let size = session.size().expect("live session dimensions");
            assert_eq!((size.rows, size.cols), (32, 100));
            assert!(session.resize(0, 100).is_err());
            let size = session.size().expect("dimensions after invalid resize");
            assert_eq!((size.rows, size.cols), (32, 100));
            assert!(session.try_wait().expect("shell status after resize").is_none());
            session.write_input(b"exit 0\r").expect("shell exit input");
        }
        #[cfg(not(windows))]
        {
            let ready = b"RV_PTY_READY";
            while !output.windows(ready.len()).any(|w| w == ready) {
                let chunk = rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .unwrap_or_else(|err| panic!("shell ready: {err}; raw output: {:?}", String::from_utf8_lossy(&output)));
                output.extend(chunk);
                assert!(output.len() <= 256 * 1024, "unexpected excessive output");
            }
            session.write_input(b"OUTPUT_OK\n").expect("PTY input");
            while !output.windows(marker.len()).any(|w| w == marker) {
                let chunk = rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .unwrap_or_else(|err| panic!("shell output: {err}; raw output: {:?}", String::from_utf8_lossy(&output)));
                output.extend(chunk);
                assert!(output.len() <= 256 * 1024, "unexpected excessive output");
            }
        }
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            if let Some(status) = session.try_wait().expect("shell status") {
                assert!(status.success(), "shell failed: {status:?}");
                break;
            }
            assert!(Instant::now() < deadline, "shell exit timeout");
            thread::sleep(Duration::from_millis(20));
        }
        let status = session.try_wait().expect("cached exit status").expect("exited");
        assert_eq!(status.exit_code(), 0);
        assert_eq!(session.terminate(Duration::ZERO).expect("already exited").exit_code(), 0);
        assert!(session.write_input(b"unused").is_err());
        drop(session);
        // Reader drains during PTY close. Bound the wait for EOF.
        let end = Instant::now() + Duration::from_secs(5);
        while !reader_thread.is_finished() && Instant::now() < end {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(reader_thread.is_finished(), "PTY reader did not finish");
        reader_thread.join().expect("reader thread");
    }

    #[test]
    fn shell_termination_is_idempotent() {
        use std::thread;
        #[cfg(windows)]
        let command = {
            let mut cmd = CommandBuilder::new("powershell.exe");
            cmd.args(["-NoLogo", "-NoProfile"]);
            cmd
        };
        #[cfg(not(windows))]
        let command = CommandBuilder::new("/bin/sh");
        let (mut session, mut reader) = TerminalSession::spawn(command, 24, 80).expect("shell spawn");
        let drain = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
        });
        assert!(session.wait_for_exit(Duration::ZERO).expect("running status").is_none());
        let status = session.terminate(Duration::from_secs(10)).expect("terminate owned shell");
        assert!(!status.success(), "terminated shell unexpectedly succeeded: {status:?}");
        let again = session.terminate(Duration::ZERO).expect("repeat termination");
        assert_eq!(status.exit_code(), again.exit_code());
        assert!(session.try_wait().unwrap().is_some());
        assert!(session.write_input(b"unused").is_err());
        drop(session);
        let deadline = Instant::now() + Duration::from_secs(5);
        while !drain.is_finished() && Instant::now() < deadline { thread::sleep(Duration::from_millis(20)); }
        assert!(drain.is_finished(), "PTY reader did not finish after termination");
        drain.join().expect("reader thread");
    }

    fn spawn_cleanup_fixture() -> (TerminalSession, std::thread::JoinHandle<()>) {
        #[cfg(windows)]
        let command = {
            let mut cmd = CommandBuilder::new("powershell.exe");
            cmd.args(["-NoLogo", "-NoProfile"]);
            cmd
        };
        #[cfg(not(windows))]
        let command = CommandBuilder::new("/bin/sh");
        let (session, mut reader) = TerminalSession::spawn(command, 24, 80).expect("fixture spawn");
        let drain = std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
        });
        (session, drain)
    }

    fn join_cleanup_reader(drain: std::thread::JoinHandle<()>) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !drain.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(drain.is_finished(), "PTY reader did not finish after close");
        drain.join().expect("reader thread");
    }

    #[test]
    fn repeated_session_close_reaps_shell() {
        for _ in 0..3 {
            let (mut session, drain) = spawn_cleanup_fixture();
            assert!(session.try_wait().expect("running status").is_none());
            let status = session.close(Duration::from_secs(10)).expect("close and reap shell");
            assert!(!status.success(), "expected terminated shell: {status:?}");
            join_cleanup_reader(drain);
        }
    }

    #[test]
    fn dropped_session_releases_reader() {
        let (mut session, drain) = spawn_cleanup_fixture();
        assert!(session.try_wait().expect("running status").is_none());
        drop(session);
        join_cleanup_reader(drain);
    }

}
