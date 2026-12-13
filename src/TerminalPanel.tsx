import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './terminal.css';

function Renderer() {
  const host = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState('');
  useEffect(() => {
    const element = host.current!;
    const terminal = new Terminal({ disableStdin: true, fontFamily: 'Consolas, Menlo, monospace', fontSize: 13, scrollback: 5000, cursorBlink: false, theme: { background: '#0b141c', foreground: '#d5e3ed', cursor: '#a6cfca' } });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!element.clientWidth || !element.clientHeight) return;
        fit.fit();
        setDimensions(`${terminal.cols} × ${terminal.rows}`);
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    terminal.writeln('\x1b[36mRV Terminal\x1b[0m');
    terminal.writeln('Renderer preview - shell not connected.');
    return () => { observer.disconnect(); cancelAnimationFrame(frame); terminal.dispose(); };
  }, []);
  return <><div ref={host} className="rv-terminal-host" aria-label="Terminal renderer"/><div className="rv-terminal-status">Renderer only <span>{dimensions}</span></div></>;
}

export default function TerminalPanel() {
  const [open, setOpen] = useState(false);
  return <section className="rv-terminal-panel" aria-label="Integrated Terminal">
    <div className="rv-terminal-bar"><button type="button" aria-expanded={open} aria-controls="rv-terminal-content" onClick={() => setOpen(value => !value)}>›_ Terminal</button>{open && <span>Development · Not connected</span>}</div>
    {open && <div id="rv-terminal-content" className="rv-terminal-content"><Renderer/></div>}
  </section>;
}
