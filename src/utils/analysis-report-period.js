// Reporting-only storage, never used to authorize an order.
const PREFIX='quant-overall:v1:';
const epochKey=kind=>PREFIX+kind+':epoch';
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
export const newAnalysisPeriod=kind=>{
 try {
  for(let i=sessionStorage.length-1;i>=0;i--){const k=sessionStorage.key(i);if(k?.startsWith(PREFIX+kind+':'))sessionStorage.removeItem(k);}
  sessionStorage.setItem(epochKey(kind),uid());
 }catch{/* reporting must not interfere with authentication */}
};
export const analysisEpoch=kind=>{try{let e=sessionStorage.getItem(epochKey(kind));if(!e){e=uid();sessionStorage.setItem(epochKey(kind),e);}return e;}catch{return null;}};
export const currentAnalysisEpoch=kind=>{try{return sessionStorage.getItem(epochKey(kind));}catch{return null;}};
export const analysisKey=(kind,owner,id,currency)=>PREFIX+kind+':'+[owner||'',id,currency].map(encodeURIComponent).join(':');
