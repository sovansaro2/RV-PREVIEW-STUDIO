import { lazy, Suspense, useState } from 'react';
import './terminal.css';

const Renderer = lazy(() => import('./TerminalRenderer'));
type Tab = 'development' | 'server';

export default function TerminalPanel() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [serverTab, setServerTab] = useState(true);
  const [active, setActive] = useState<Tab>('development');
  const [confirmClose, setConfirmClose] = useState(false);
  const toggle = () => {
    setConfirmClose(false);
    setConfirmEnd(false);
    if (!open) setMounted(true);
    setOpen(!open);
  };
  return <section className="rv-terminal-panel" aria-label="Integrated Terminal">
    <div className="rv-terminal-bar"><button type="button" aria-expanded={open} aria-controls="rv-terminal-content" onClick={toggle}>›_ Terminal</button>
      {open && <><div className="rv-terminal-tabs" role="tablist" aria-label="Terminal tabs">
        <button type="button" role="tab" id="rv-tab-development" aria-selected={active === 'development'} aria-controls="rv-pane-development" onClick={() => setActive('development')}>1. Development</button>
        {serverTab && <button type="button" role="tab" id="rv-tab-server" aria-selected={active === 'server'} aria-controls="rv-pane-server" onClick={() => setActive('server')}>2. Server</button>}
      </div>{serverTab ? <button className="rv-tab-action" type="button" aria-label="Remove Server tab" onClick={() => { setConfirmEnd(false); setConfirmClose(true); }}>×</button> : <button className="rv-tab-action" type="button" aria-label="Add Server tab" onClick={() => { setServerTab(true); setActive('server'); }}>+</button>}<button type="button" className="rv-tab-action" aria-label="End terminal sessions" onClick={() => { setConfirmClose(false); setConfirmEnd(true); }}>End</button></>}
    </div>
    {open && confirmClose && <div className="rv-terminal-confirm" role="group" aria-label="Confirm Server tab close">
      <span>Close Server? Running commands will be stopped.</span>
      <button type="button" autoFocus onClick={() => setConfirmClose(false)}>Cancel</button>
      <button type="button" onClick={() => { setConfirmClose(false); setActive('development'); setServerTab(false); }}>Close Server</button>
    </div>}
    {open && confirmEnd && <div className="rv-terminal-confirm" role="group" aria-label="Confirm end terminal sessions">
      <span>End all terminal sessions? Running commands will be stopped.</span>
      <button type="button" autoFocus onClick={() => setConfirmEnd(false)}>Cancel</button>
      <button type="button" onClick={() => { setConfirmEnd(false); setConfirmClose(false); setOpen(false); setMounted(false); setActive('development'); setServerTab(true); }}>End Sessions</button>
    </div>}
    {mounted && <div id="rv-terminal-content" className="rv-terminal-content" hidden={!open}>
      <div id="rv-pane-development" className="rv-terminal-pane" role="tabpanel" aria-labelledby="rv-tab-development" hidden={active !== 'development'}><Suspense fallback={<div role="status">Loading Terminal…</div>}><Renderer slot="development" active={open && active === 'development'}/></Suspense></div>
      {serverTab && <div id="rv-pane-server" className="rv-terminal-pane" role="tabpanel" aria-labelledby="rv-tab-server" hidden={active !== 'server'}><Suspense fallback={<div role="status">Loading Terminal…</div>}><Renderer slot="server" active={open && active === 'server'}/></Suspense></div>}
    </div>}
  </section>;
}
