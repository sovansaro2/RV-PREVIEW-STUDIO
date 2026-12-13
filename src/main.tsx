import React, {useState,useRef,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { refreshSummary } from './refresh.mjs';
import { normalizeUrl } from './url.mjs';
import { connectionMessage, connectionError, type ConnectionState } from './connection.mjs';
const presets = {Mobile:[['iPhone 15',393,852],['Android',360,800]],Tablet:[['iPad',820,1180]],Desktop:[['Desktop',1920,1080],['Laptop',1366,768]]} as const;
type Mode = keyof typeof presets | 'Split';
function Preview({url,w,h,kind,revision,zoom}:{url:string,w:number,h:number,kind:string,revision:number,zoom:number}) {
 const ref=useRef<HTMLDivElement>(null); const [size,setSize]=useState({w:1,h:1});
 useEffect(()=>{const el=ref.current!;const observer=new ResizeObserver(([e])=>setSize({w:e.contentRect.width,h:e.contentRect.height}));observer.observe(el);return ()=>observer.disconnect()},[]);
 const scale=Math.min((size.w-24)/w,(size.h-38)/h,1)*zoom;
 return <section className="preview" ref={ref}><div className="device-label">{kind} <span>{w} × {h}</span></div><div className="device-wrap" style={{width:w*Math.max(.01,scale),height:h*Math.max(.01,scale)}}><div className={'device '+kind.toLowerCase()} style={{width:w,height:h,transform:`scale(${Math.max(.01,scale)})`}}>{url?<iframe key={revision+url} title={kind+' preview'} src={url} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"/>:<div className="demo"><header><strong>RV / DEMO</strong><span>Preview</span></header><main><small>RESPONSIVE WORKSPACE</small><h1>Make room for your ideas.</h1><p>Open a running project to see it at any screen size.</p><div className="demo-grid">{['Design','Develop','Preview'].map(x=><article key={x}>{x}</article>)}</div></main></div>}</div></div></section>
}
function App(){const [draft,setDraft]=useState('http://localhost:5173');const [url,setUrl]=useState('');const [mode,setMode]=useState<Mode>('Split');const [preset,setPreset]=useState(0);const [rot,setRot]=useState(false);const [zoom,setZoom]=useState(1);const [rev,setRev]=useState(0);const [error,setError]=useState('');const [nativeBusy,setNativeBusy]=useState(false);const [status,setStatus]=useState<ConnectionState>('idle');const lastAction=useRef<'web'|'native'|'refresh'>('web');const busy=useRef(false);const [refreshInfo,setRefreshInfo]=useState('');
 async function checkedUrl(){
  const normalized=normalizeUrl(draft);
  const result=await invoke<string>('check_local_server',{url:normalized});
  setDraft(normalized); return {normalized,result};
 }
 async function run(action:'web'|'native'){
  if(busy.current)return; busy.current=true;setRefreshInfo('');lastAction.current=action;setNativeBusy(true);setError('');setStatus('checking');
  try{const {normalized,result}=await checkedUrl();
   if(action==='native'){setStatus('opening');await invoke('open_native_preview',{url:normalized,width:dims[0],height:dims[1],device:mode==='Split'?'Mobile':mode});setStatus('native');}
   else{setUrl(normalized);setRev(x=>x+1);setStatus(result==='reachable'?'reachable':'unchecked');}
  }catch(e){setError(connectionError(e));setStatus('error');}finally{busy.current=false;setNativeBusy(false);}
 }
 async function refreshAll(){
  if(busy.current)return; busy.current=true;lastAction.current='refresh';setNativeBusy(true);setError('');setStatus('checking');
  try{if(url)setRev(x=>x+1);const count=await invoke<number>('refresh_native_previews');setRefreshInfo(refreshSummary(Boolean(url),count));setStatus('idle');}
  catch(e){setRefreshInfo('');setError(connectionError(e));setStatus('error');}finally{busy.current=false;setNativeBusy(false);}
 }
 function open(){return run('web')}
 const selected=presets[mode==='Split'?'Mobile':mode][preset]??presets.Mobile[0];const dims=rot?[selected[2],selected[1]]:[selected[1],selected[2]];
 function openNative(){return run('native')}
 return <div className="app"><header className="brand"><div className="logo">▣</div><strong>RV Preview Studio</strong><span className="version">V1.0 · Phase 02.4</span></header><form className="address" onSubmit={e=>{e.preventDefault();open()}}><input aria-label="Project URL" disabled={nativeBusy} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="http://localhost:5173"/><button type="submit" disabled={nativeBusy} className="primary">Open URL</button><button type="button" disabled={nativeBusy} onClick={openNative} title="Open selected viewport in a separate native window">{nativeBusy?'Opening…':'Native Preview'}</button><button type="button" title="Refresh all open previews" disabled={nativeBusy} onClick={refreshAll}>↻</button></form><nav>{(['Mobile','Tablet','Desktop','Split'] as Mode[]).map(m=><button key={m} className={mode===m?'active':''} onClick={()=>{setMode(m);setPreset(0);setRot(false)}}>{m}</button>)}<span className="separator"/><select aria-label="Device preset" value={preset} onChange={e=>setPreset(+e.target.value)}>{presets[mode==='Split'?'Mobile':mode].map(([name,w,h],i)=><option key={name} value={i}>{name} ({w} × {h})</option>)}</select><button onClick={()=>setRot(x=>!x)} title="Rotate">⟳</button><select aria-label="Zoom" value={zoom} onChange={e=>setZoom(+e.target.value)}><option value={1}>Fit</option><option value={.75}>75% of fit</option><option value={.5}>50% of fit</option></select></nav>{error&&<div role="alert" className="error">{error} <button onClick={()=>lastAction.current==='refresh'?refreshAll():run(lastAction.current)} disabled={nativeBusy}>Retry</button>{url&&<span> · Previous web preview retained</span>}</div>}<div className={'workspace '+(mode==='Split'?'split':'')}>{mode==='Split'&&<Preview url={url} w={dims[0]} h={dims[1]} kind="Mobile" revision={rev} zoom={zoom}/>}<Preview url={url} w={mode==='Split'?1920:dims[0]} h={mode==='Split'?1080:dims[1]} kind={mode==='Split'?'Desktop':mode} revision={rev} zoom={zoom}/></div><footer><span className="dot" style={{background:status==='error'?'#ff9b9b':nativeBusy?'#e4c174':status==='reachable'?'#91c9c4':'#8998a8'}}/><span role="status" aria-live="polite">{refreshInfo&&!nativeBusy&&status!=='error'?refreshInfo:connectionMessage(status)}</span><span className="foot-right">Web viewport · Phase 02.4</span></footer></div>
}
createRoot(document.getElementById('root')!).render(<App/>);
