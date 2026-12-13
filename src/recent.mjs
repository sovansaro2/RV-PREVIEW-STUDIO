export const RECENT_KEY='rv-preview-studio.recent.v1';
export const LIMIT=12;
export function pathKey(path){return /^[a-z]:[\\/]|^\\\\/i.test(path)?path.replace(/\//g,'\\').replace(/\\+$/,'').toLowerCase():path.replace(/\/+$/,'')||'/';}
export function normalizeRecent(value){
 if(!Array.isArray(value))return [];
 const seen=new Set(); const out=[];
 for(const x of value){if(!x||typeof x.path!=='string'||!x.path.trim()||x.path.length>32768||x.path.includes('\0')||!Number.isFinite(x.used)||seen.has(pathKey(x.path)))continue;seen.add(pathKey(x.path));out.push({path:x.path,pinned:x.pinned===true,used:x.used});}
 return out.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.used-a.used).slice(0,LIMIT);
}
export function loadRecent(storage){try{return normalizeRecent(JSON.parse(storage.getItem(RECENT_KEY)||'[]'));}catch{return [];}}
export function saveRecent(storage,items){try{storage.setItem(RECENT_KEY,JSON.stringify(normalizeRecent(items)));return true;}catch{return false;}}
export function touchRecent(items,path,now=Date.now()){const old=items.find(x=>pathKey(x.path)===pathKey(path));return normalizeRecent([{path,pinned:old?.pinned??false,used:now},...items.filter(x=>pathKey(x.path)!==pathKey(path))]);}
export function togglePin(items,path){return normalizeRecent(items.map(x=>pathKey(x.path)===pathKey(path)?{...x,pinned:!x.pinned}:x));}
export function removeRecent(items,path){return items.filter(x=>pathKey(x.path)!==pathKey(path));}
