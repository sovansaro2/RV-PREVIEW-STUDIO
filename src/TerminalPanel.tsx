import { lazy, Suspense, useState } from 'react';
import './terminal.css';

const Renderer = lazy(() => import('./TerminalRenderer'));
type Tab = 'development' | 'server';

export default function TerminalPanel() {
  const [open, setOpen] = useState(false);
  const [serverTab, setServerTab] = useState(false);
  const [active, setActive] = useState<Tab>('development');
  const toggle = () => {
    if (open) { setActive('development'); setServerTab(false); }
    setOpen(!open);
  };
  return <section className="rv-terminal-panel" aria-label="Integrated Terminal">
    <div className="rv-terminal-bar"><button type="button" aria-expanded={open} aria-controls="rv-terminal-content" onClick={toggle}>›_ Terminal</button>
      {open && <><div className="rv-terminal-tabs" role="tablist" aria-label="Terminal tabs">
        <button type="button" role="tab" id="rv-tab-development" aria-selected={active === 'development'} aria-controls="rv-pane-development" onClick={() => setActive('development')}>1. Development</button>
        {serverTab && <button type="button" role="tab" id="rv-tab-server" aria-selected={active === 'server'} aria-controls="rv-pane-server" onClick={() => setActive('server')}>2. Server</button>}
      </div>{serverTab ? <button className="rv-tab-action" type="button" aria-label="Remove Server tab" onClick={() => { setActive('development'); setServerTab(false); }}>×</button> : <button className="rv-tab-action" type="button" aria-label="Add Server tab" onClick={() => { setServerTab(true); setActive('server'); }}>+</button>}</>}
    </div>
    {open && <div id="rv-terminal-content" className="rv-terminal-content">
      <div id="rv-pane-development" className="rv-terminal-pane" role="tabpanel" aria-labelledby="rv-tab-development" hidden={active !== 'development'}><Suspense fallback={<div role="status">Loading Terminal…</div>}><Renderer slot="development" active={active === 'development'}/></Suspense></div>
      {serverTab && <div id="rv-pane-server" className="rv-terminal-pane" role="tabpanel" aria-labelledby="rv-tab-server" hidden={active !== 'server'}><Suspense fallback={<div role="status">Loading Terminal…</div>}><Renderer slot="server" active={active === 'server'}/></Suspense></div>}
    </div>}
  </section>;
}
