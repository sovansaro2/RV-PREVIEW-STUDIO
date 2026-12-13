import React, {useState,useRef,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { normalizeUrl } from './url.mjs';
const presets = {Mobile:[['iPhone 15',393,852],['Android',360,800]],Tablet:[['iPad',820,1180]],Desktop:[['Desktop',1920,1080],['Laptop',1366,768]]} as const;
type Mode = keyof typeof presets | 'Split';
function Preview({url,w,h,kind,revision,zoom}:{url:string,w:number,h:number,kind:string,revision:number,zoom:number}) {
 const ref=useRef<HTMLDivElement>(null); const [size,setSize]=useState({w:1,h:1});
 useEffect(()=>{const el=ref.current!;const observer=new ResizeObserver(([e])=>setSize({w:e.contentRect.width,h:e.contentRect.height}));observer.observe(el);return ()=>observer.disconnect()},[]);
 const scale=Math.min((size.w-24)/w,(size.h-38)/h,1)*zoom;
 return <section className="preview" ref={ref}><div className="device-label">{kind} <span>{w} × {h}</span></div><div className="device-wrap" style={{width:w*Math.max(.01,scale),height:h*Math.max(.01,scale)}}><div className={'device '+kind.toLowerCase()} style={{width:w,height:h,transform:`scale(${Math.max(.01,scale)})`}}>{url?<iframe key={revision+url} title={kind+' preview'} src={url} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"/>:<div className="demo"><header><strong>RV / DEMO</strong><span>Preview</span></header><main><small>RESPONSIVE WORKSPACE</small><h1>Make room for your ideas.</h1><p>Open a running project to see it at any screen size.</p><div className="demo-grid">{['Design','Develop','Preview'].map(x=><article key={x}>{x}</article>)}</div></main></div>}</div></div></section>
}
function App(){const [draft,setDraft]=useState('http://localhost:5173');const [url,setUrl]=useState('');const [mode,setMode]=useState<Mode>('Split');const [preset,setPreset]=useState(0);const [rot,setRot]=useState(false);const [zoom,setZoom]=useState(1);const [rev,setRev]=useState(0);const [error,setError]=useState('');const [nativeBusy,setNativeBusy]=useState(false);const [nativeStatus,setNativeStatus]=useState('');
 async function checkedUrl(){
  const normalized=normalizeUrl(draft);
  const result=await invoke<string>('check_local_server',{url:normalized});
  setNativeStatus(result==='reachable'?'Local server reachable · page rendering not verified':'External URL · connection not verified');
  setDraft(normalized); return normalized;
 }
 async function open(){if(nativeBusy)return;setNativeBusy(true);setError('');setNativeStatus('');try{const u=await checkedUrl();setUrl(u);setRev(x=>x+1)}catch(e){setError(String(e))}finally{setNativeBusy(false)}}
 const selected=presets[mode==='Split'?'Mobile':mode][preset]??presets.Mobile[0];const dims=rot?[selected[2],selected[1]]:[selected[1],selected[2]];
 async function openNative(){
  if(nativeBusy)return;
  setError('');setNativeStatus('');setNativeBusy(true);
  try {
   const u=await checkedUrl();
   await invoke('open_native_preview',{url:u,width:dims[0],height:dims[1],device:mode==='Split'?'Mobile':mode});
   setNativeStatus('Native window opened · page rendering not verified');
  } catch(e){setError(String(e));} finally{setNativeBusy(false);}
 }
 return <div className="app"><header className="brand"><div className="logo">▣</div><strong>RV Preview Studio</strong><span className="version">V1.0 · Phase 02.2</span></header><form className="address" onSubmit={e=>{e.preventDefault();open()}}><input aria-label="Project URL" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="http://localhost:5173"/><button type="submit" disabled={nativeBusy} className="primary">Open URL</button><button type="button" disabled={nativeBusy} onClick={openNative} title="Open selected viewport in a separate native window">{nativeBusy?'Opening…':'Native Preview'}</button><button type="button" title="Refresh" onClick={()=>setRev(x=>x+1)}>↻</button></form><nav>{(['Mobile','Tablet','Desktop','Split'] as Mode[]).map(m=><button key={m} className={mode===m?'active':''} onClick={()=>{setMode(m);setPreset(0);setRot(false)}}>{m}</button>)}<span className="separator"/><select aria-label="Device preset" value={preset} onChange={e=>setPreset(+e.target.value)}>{presets[mode==='Split'?'Mobile':mode].map(([name,w,h],i)=><option key={name} value={i}>{name} ({w} × {h})</option>)}</select><button onClick={()=>setRot(x=>!x)} title="Rotate">⟳</button><select aria-label="Zoom" value={zoom} onChange={e=>setZoom(+e.target.value)}><option value={1}>Fit</option><option value={.75}>75% of fit</option><option value={.5}>50% of fit</option></select></nav>{error&&<div role="alert" className="error">{error}</div>}<div className={'workspace '+(mode==='Split'?'split':'')}>{mode==='Split'&&<Preview url={url} w={dims[0]} h={dims[1]} kind="Mobile" revision={rev} zoom={zoom}/>}<Preview url={url} w={mode==='Split'?1920:dims[0]} h={mode==='Split'?1080:dims[1]} kind={mode==='Split'?'Desktop':mode} revision={rev} zoom={zoom}/></div><footer><span className="dot"/> {nativeStatus || (url?'URL preview · connection not verified':'Demo preview')}<span className="foot-right">Web viewport · Phase 02.2</span></footer></div>
}
createRoot(document.getElementById('root')!).render(<App/>);
