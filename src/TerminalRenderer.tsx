import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

type Batch = { bytes: number[]; dropped: number; eof: boolean; error: string | null };
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
// Serialize mount/unmount only within the same tab slot.
const lifecycles = new Map<string, Promise<void>>();
const busy = (e: unknown) => String(e).includes('Terminal session busy or unavailable.');
async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await invoke<T>(command, args); }
    catch (e) { if (!busy(e) || attempt >= 20) throw e; await sleep(50); }
  }
}

export default function Renderer({ slot, active }: { slot: string; active: boolean }) {
  const activeRef = useRef(active);
  const focusRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    activeRef.current = active;
    if (active) focusRef.current?.();
  }, [active]);
  const host = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState('');
  const [status, setStatus] = useState('Connecting…');
  const [sessionId, setSessionId] = useState('');
  useEffect(() => {
    const element = host.current!;
    const terminal = new Terminal({ fontFamily: 'Consolas, Menlo, monospace', fontSize: 13, scrollback: 5000, cursorBlink: false, theme: { background: '#0b141c', foreground: '#d5e3ed', cursor: '#a6cfca' } });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    let stopped = false, frame = 0, ready = false, id = '', queued = 0, overflow = false;
    let fitted: {rows:number;cols:number} | null = null;
    const input: Uint8Array[] = [];
    const encoder = new TextEncoder();
    const report = (text: string) => { if (!stopped) setStatus(text); };
    const enqueue = (bytes: Uint8Array) => {
      if (stopped || !ready || !bytes.length || overflow) return;
      if (queued + bytes.length > 64 * 1024) { overflow = true; return; }
      for (let i = 0; i < bytes.length; i += 4096) input.push(bytes.slice(i, i + 4096));
      queued += bytes.length;
    };
    const data = terminal.onData(value => enqueue(encoder.encode(value)));
    const binary = terminal.onBinary(value => enqueue(Uint8Array.from(value, c => c.charCodeAt(0))));
    // Do not let a pasted newline or control sequence execute a command automatically.
    const paste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain');
      if (!ready || text === undefined || /[\x00-\x1f\x7f-\x9f]/.test(text)) {
        event.preventDefault(); event.stopImmediatePropagation();
        report('Paste blocked: use a single line');
      }
    };
    element.addEventListener('paste', paste, true);
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (stopped || !element.clientWidth || !element.clientHeight) return;
        fit.fit();
        if (terminal.cols > 500 || terminal.rows > 500) terminal.resize(Math.min(500, terminal.cols), Math.min(500, terminal.rows));
        fitted = { rows: terminal.rows, cols: terminal.cols };
        setDimensions(`${terminal.cols} × ${terminal.rows}`);
      });
    };
    focusRef.current = () => { resize(); if (ready && element.clientWidth && element.clientHeight) terminal.focus(); };
    const observer = new ResizeObserver(resize);
    observer.observe(element); resize();
    const run = async () => {
      let final = 'Disconnected';
      try {
        for (let i=0; !fitted && !stopped && i<100; i++) await sleep(50);
        if (stopped) return;
        if (!fitted) throw new Error('Terminal has no fitted dimensions');
        let size = fitted;
        let lastStatusCheck = 0;
        let exitedAt: number | null = null;
        let lastOutputAt = 0;
        id = await call<string>('terminal_create', size);
        if (stopped) return;
        ready = true; setSessionId(id); report('Connected'); if (activeRef.current) terminal.focus();
        // Single in-flight command avoids overlapping access to the native registry.
        while (!stopped) {
          const now = performance.now();
          if (exitedAt === null && now - lastStatusCheck >= 200) {
            lastStatusCheck = now;
            const code = await call<number | null>('terminal_status', { sessionId: id });
            if (code !== null) {
              exitedAt = performance.now(); lastOutputAt = exitedAt;
              ready = false; input.length = 0; queued = 0;
              report('Shell closing…');
            }
          }
          if (stopped) break;
          if (overflow && exitedAt === null) throw new Error('Input queue limit reached; reconnect to continue');
          const chunk = exitedAt === null ? input.shift() : undefined;
          if (chunk) { queued -= chunk.length; await call('terminal_write', { sessionId: id, bytes: Array.from(chunk) }); }
          if (stopped) break;
          const next = fitted;
          if (exitedAt === null && next && (next.rows !== size.rows || next.cols !== size.cols)) {
            await call('terminal_resize', { sessionId: id, ...next }); size = next;
          }
          if (stopped) break;
          const batch = await call<Batch>('terminal_read', { sessionId: id });
          if (stopped) break;
          if (batch.dropped) throw new Error(`Output overflow: ${batch.dropped} bytes lost`);
          if (batch.bytes.length) {
            // xterm decodes UTF-8 across chunks and emits DSR replies via onData.
            await new Promise<void>(resolve => terminal.write(Uint8Array.from(batch.bytes), resolve));
            lastOutputAt = performance.now();
          }
          if (stopped) break;
          if (batch.error && exitedAt === null) throw new Error(batch.error);
          if (exitedAt !== null) {
            // ConPTY can retain the reader until its master is closed. Drain briefly
            // after confirmed child exit, then release the native handles in finally.
            const t = performance.now();
            if (batch.eof || (!batch.bytes.length && t - lastOutputAt >= 250) || t - exitedAt >= 2000) {
              final = 'Shell exited'; break;
            }
          } else if (batch.eof) {
            const code = await call<number | null>('terminal_status', { sessionId: id });
            if (code === null) throw new Error('Terminal output closed before shell exit');
            final = 'Shell exited'; break;
          }
          if (!input.length && !batch.bytes.length) await sleep(35);
        }
      } catch (e) { final = `Terminal error: ${String(e)}`; }
      finally {
        ready = false; input.length = 0; queued = 0;
        if (id) {
          try { await call('terminal_close', { sessionId: id }); }
          catch (e) { final = `Close failed: ${String(e)}`; }
        }
        if (!stopped) { setSessionId(''); report(final); }
      }
    };
    // Closing during a pending xterm write must not strand its callback on dispose.
    const owned = (lifecycles.get(slot) ?? Promise.resolve()).catch(() => {}).then(run);
    lifecycles.set(slot, owned);
    void owned.then(() => { if (lifecycles.get(slot) === owned) lifecycles.delete(slot); });
    return () => {
      stopped = true; ready = false; focusRef.current = null;
      observer.disconnect(); cancelAnimationFrame(frame);
      element.removeEventListener('paste', paste, true); data.dispose(); binary.dispose();
      // Keep the renderer alive until the in-flight parser callback completes.
      void owned.then(() => terminal.dispose(), () => terminal.dispose());
    };
  }, [slot]);
  return <><div ref={host} className="rv-terminal-host" aria-label="Terminal renderer"/><div className="rv-terminal-status" data-session-id={sessionId}><span role="status">{status}</span><span>{dimensions}</span></div></>;
}
