import React, {useState,useRef,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import { open as selectFolder } from '@tauri-apps/plugin-dialog';
import { projectName } from './project.mjs';
import { invoke } from '@tauri-apps/api/core';
import { refreshSummary } from './refresh.mjs';
import { normalizeUrl } from './url.mjs';
import { connectionMessage, connectionError, type ConnectionState } from './connection.mjs';
import { presets, viewport, fitScale } from './devices.mjs';
type Mode = keyof typeof presets | 'Split';
function Preview({url,w,h,kind,revision,zoom}:{url:string,w:number,h:number,kind:string,revision:number,zoom:number}) {
 const ref=useRef<HTMLDivElement>(null); const [size,setSize]=useState({w:1,h:1});
 useEffect(()=>{const el=ref.current!;const observer=new ResizeObserver(([e])=>setSize({w:e.contentRect.width,h:e.contentRect.height}));observer.observe(el);return ()=>observer.disconnect()},[]);
 const scale=fitScale(size.w,size.h,w,h,zoom);
 return <section className="preview" ref={ref}><div className="device-label">{kind} <span>{w} × {h}</span></div><div className="device-wrap" style={{width:w*scale,height:h*scale}}><div className={'device '+kind.toLowerCase()} style={{width:w,height:h,transform:`scale(${scale})`}}>{url?<iframe key={revision+url} title={kind+' preview'} src={url} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"/>:<div className="demo"><header><strong>RV / DEMO</strong><span>Preview</span></header><main><small>RESPONSIVE WORKSPACE</small><h1>Make room for your ideas.</h1><p>Open a running project to see it at any screen size.</p><div className="demo-grid">{['Design','Develop','Preview'].map(x=><article key={x}>{x}</article>)}</div></main></div>}</div></div></section>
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
   if(action==='native'){setStatus('opening');if(mode==='Split'){await invoke('open_native_split',{url:normalized,width:dims[0],height:dims[1]});}else{await invoke('open_native_preview',{url:normalized,width:dims[0],height:dims[1],device:mode});}setStatus('native');}
   else{setUrl(normalized);setRev(x=>x+1);setStatus(result==='reachable'?'reachable':'unchecked');}
  }catch(e){setError(connectionError(e));setStatus('error');}finally{busy.current=false;setNativeBusy(false);}
 }
 async function refreshAll(){
  if(busy.current)return; busy.current=true;lastAction.current='refresh';setNativeBusy(true);setError('');setStatus('checking');
  try{if(url)setRev(x=>x+1);const count=await invoke<number>('refresh_native_previews');setRefreshInfo(refreshSummary(Boolean(url),count));setStatus('idle');}
  catch(e){setRefreshInfo('');setError(connectionError(e));setStatus('error');}finally{busy.current=false;setNativeBusy(false);}
 }
 const [folder,setFolder]=useState(''); const [serverUrl,setServerUrl]=useState(''); const [serverBusy,setServerBusy]=useState(false); const [serverInfo,setServerInfo]=useState('');
 async function startServer(){if(!folder||serverBusy||serverUrl)return; if(!window.confirm('Start Vite in this trusted project? Its configuration and plugins may execute code.'))return; setServerBusy(true);setFolderError('');setServerInfo('Starting server…');try{const address=await invoke<string>('start_dev_server',{folder});setServerUrl(address);setDraft(address);setUrl(address);setRev(x=>x+1);setStatus('reachable');setServerInfo('Server reachable');}catch(e){setFolderError(String(e));setServerInfo('');}finally{setServerBusy(false);}}
 async function stopServer(){setServerBusy(true);setFolderError('');try{await invoke('stop_dev_server');setServerUrl('');setServerInfo('Server stopped');setStatus('idle');}catch(e){setFolderError(String(e));}finally{setServerBusy(false);}}
 useEffect(()=>{if(!serverUrl||serverBusy)return;let active=true;const timer=setInterval(()=>{invoke<boolean>('dev_server_status').then(r=>{if(active&&!r){setServerUrl('');setServerInfo('Server exited');setStatus('idle');}}).catch(()=>{});},2000);return()=>{active=false;clearInterval(timer)}},[serverUrl,serverBusy]); const [folderError,setFolderError]=useState(''); const [picking,setPicking]=useState(false);
 async function chooseProject(){ if(picking||busy.current)return;setPicking(true);setFolderError('');try{const path=await selectFolder({directory:true,multiple:false,title:'Open Project Folder'});if(typeof path==='string'&&path)setFolder(path);}catch(e){setFolderError(String(e));}finally{setPicking(false);} }
 function open(){return run('web')}
 const dims=viewport(mode,preset,rot);
 function openNative(){return run('native')}
 return <div className="app"><header className="brand"><div className="logo">▣</div><strong>RV Preview Studio</strong><span className="version">V1.0 · Phase 04.2</span><button type="button" disabled={picking||nativeBusy||serverBusy||!!serverUrl} onClick={chooseProject} style={{marginLeft:"auto",fontSize:13}}>Open Project</button></header>{folder&&<div style={{display:"flex",alignItems:"center",gap:8,fontSize:12,minWidth:0}}><span title={folder} style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",flex:1}}>Project: {projectName(folder)} · {folder}</span><button type="button" onClick={()=>setFolder('')} disabled={picking||serverBusy||!!serverUrl}>Clear</button><button type="button" disabled={serverBusy||!!serverUrl||nativeBusy} onClick={startServer}>Start</button><button type="button" disabled={serverBusy||!serverUrl} onClick={stopServer}>Stop</button><span role="status">{serverInfo}{serverUrl?` · ${serverUrl}`:""}</span></div>}{folderError&&<div className="error" role="alert">{folderError}</div>}<form className="address" onSubmit={e=>{e.preventDefault();open()}}><input aria-label="Project URL" disabled={nativeBusy} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="http://localhost:5173"/><button type="submit" disabled={nativeBusy} className="primary">Open URL</button><button type="button" disabled={nativeBusy} onClick={openNative} title="Open native preview; Split opens desktop and mobile side by side">{nativeBusy?'Opening…':mode==='Split'?'Native Split':'Native Preview'}</button><button type="button" title="Refresh all open previews" disabled={nativeBusy} onClick={refreshAll}>↻</button></form><nav>{(['Mobile','Tablet','Desktop','Split'] as Mode[]).map(m=><button key={m} className={mode===m?'active':''} onClick={()=>{setMode(m);setPreset(0);setRot(false)}}>{m}</button>)}<span className="separator"/><select aria-label="Device preset" value={preset} onChange={e=>setPreset(+e.target.value)}>{presets[mode==='Split'?'Mobile':mode].map(([name,w,h],i)=><option key={name} value={i}>{name} ({w} × {h})</option>)}</select><button onClick={()=>setRot(x=>!x)} title="Rotate">⟳</button><select aria-label="Zoom" value={zoom} onChange={e=>setZoom(+e.target.value)}><option value={1}>Fit</option><option value={.75}>75% of fit</option><option value={.5}>50% of fit</option></select></nav>{error&&<div role="alert" className="error">{error} <button onClick={()=>lastAction.current==='refresh'?refreshAll():run(lastAction.current)} disabled={nativeBusy}>Retry</button>{url&&<span> · Previous web preview retained</span>}</div>}<div className={'workspace '+(mode==='Split'?'split':'')}>{mode==='Split'&&<Preview url={url} w={dims[0]} h={dims[1]} kind="Mobile" revision={rev} zoom={zoom}/>}<Preview url={url} w={mode==='Split'?1920:dims[0]} h={mode==='Split'?1080:dims[1]} kind={mode==='Split'?'Desktop':mode} revision={rev} zoom={zoom}/></div><footer><span className="dot" style={{background:status==='error'?'#ff9b9b':nativeBusy?'#e4c174':status==='reachable'?'#91c9c4':'#8998a8'}}/><span role="status" aria-live="polite">{refreshInfo&&!nativeBusy&&status!=='error'?refreshInfo:connectionMessage(status)}</span><span className="foot-right">Web viewport · Phase 04.2</span></footer></div>
}
createRoot(document.getElementById('root')!).render(<App/>);
