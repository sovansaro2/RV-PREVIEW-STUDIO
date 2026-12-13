//! Native PTY allocation only. No shell or IPC is exposed at this stage.
#![allow(dead_code)]

use portable_pty::{native_pty_system, PtyPair, PtySize};

pub(crate) fn open_terminal(rows: u16, cols: u16) -> Result<PtyPair, String> {
    if !(1..=500).contains(&rows) || !(1..=500).contains(&cols) {
        return Err("Terminal dimensions must be between 1 and 500.".into());
    }
    native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|err| format!("Could not open native terminal: {err}"))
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
}
