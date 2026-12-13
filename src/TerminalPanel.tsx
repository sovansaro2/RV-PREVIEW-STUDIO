import { lazy, Suspense, useState } from 'react';
import './terminal.css';

const Renderer = lazy(() => import('./TerminalRenderer'));

export default function TerminalPanel() {
  const [open, setOpen] = useState(false);
  return <section className="rv-terminal-panel" aria-label="Integrated Terminal">
    <div className="rv-terminal-bar"><button type="button" aria-expanded={open} aria-controls="rv-terminal-content" onClick={() => setOpen(value => !value)}>›_ Terminal</button>{open && <span>Development · Not connected</span>}</div>
    {open && <div id="rv-terminal-content" className="rv-terminal-content"><Suspense fallback={<div role="status">Loading Terminal…</div>}><Renderer/></Suspense></div>}
  </section>;
}
