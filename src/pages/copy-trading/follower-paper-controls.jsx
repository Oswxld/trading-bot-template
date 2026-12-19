import React,{useEffect,useRef,useState} from 'react';
const states={start:'active',pause:'paused',resume:'active',stop:'stopped'};
const labels={not_created:'Not created',inactive:'Inactive',active:'Active',paused:'Paused',stopped:'Stopped'};
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
function parse(data,id){
 const s=data?.session;
 if(data?.success!==true||data.executionEnabled!==false||s?.executionAuthorized!==false||s.simulated!==true||
 s.accountId!==id.accountId||s.recordId!==id.recordId||s.accountType!=='demo'||typeof s.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(s.currency)||
 !int(s.settingsRevision,1,2147483647)||!int(s.revision,0,2147483647))return null;
 if(s.state==='not_created')return s.sessionId===null&&s.sessionSettingsRevision===null&&s.balanceMinor===null&&s.revision===0&&s.action===null&&s.changedAt===null?s:null;
 if(typeof s.sessionId!=='string'||!UUID.test(s.sessionId)||!int(s.sessionSettingsRevision,1,2147483647)||!int(s.balanceMinor,1,100000000))return null;
 if(s.revision===0)return s.state==='inactive'&&s.action===null&&s.changedAt===null?s:null;
 return Object.hasOwn(states,s.action)&&s.state===states[s.action]&&Number.isFinite(Date.parse(s.changedAt))?s:null;
}
function parseBalance(value){
 if(!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(value))return null;
 const [w,f='']=value.split('.'),n=Number(w)*100+Number(f.padEnd(2,'0'));
 return int(n,1,100000000)?n:null;
}
export default function FollowerPaperControls({accountId,accountType,recordId,getSessionToken}){
 const [status,setStatus]=useState(null),[balance,setBalance]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef(null);
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
 const enabled=accountType==='demo'&&!!recordId;
 async function send(action){
  if(!enabled||pending.current||(action!=='read'&&!status))return;
  const token=getSessionToken?.();
  if(!token){setStatus(null);setError('Session changed. Sign in again.');return;}
  const payload={accountId,accountType,recordId,action};
  if(action==='create'){
   const n=parseBalance(balance);if(n===null)return;
   Object.assign(payload,{expectedSettingsRevision:status.settingsRevision,balanceMinor:n});
  }else if(action!=='read')Object.assign(payload,{sessionId:status.sessionId,expectedRevision:status.revision});
  const controller=new AbortController();pending.current=controller;
  const timer=setTimeout(()=>controller.abort(),30000);
  setBusy(true);setError('');
  try{
   const response=await fetch('/api/copy-trading/paper-follower',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});
   const data=await response.json();
   if(pending.current!==controller)return;
   if(controller.signal.aborted||getSessionToken?.()!==token)throw Error('session changed');
   const next=response.ok?parse(data,payload):null;
   if(!next||(action==='create'&&(next.state!=='inactive'||next.balanceMinor!==payload.balanceMinor||next.sessionSettingsRevision!==payload.expectedSettingsRevision))||
    (action!=='read'&&action!=='create'&&(next.sessionId!==payload.sessionId||next.revision!==payload.expectedRevision+1||next.action!==action)))throw Error('unverified status');
   setStatus(next);
  }catch{
   if(pending.current===controller){setStatus(null);setError(action==='read'?'Paper session unavailable. Check authorisation and save settings first.':'Paper command outcome unconfirmed. Refresh session status before trying again.');}
  }finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 }
 const state=status?.state,canChange=enabled&&!busy&&!!status?.sessionId&&status.revision<2147483647;
 const currentSettings=status?.settingsRevision===status?.sessionSettingsRevision;
 return <div>
  <p role='status' className='ct-muted'>{enabled?(state?'Paper copying: '+labels[state]:'Paper copying: status not loaded'):'Paper controls require verified demo authorisation.'}</p>
  {state==='not_created'&&<div className='ct-controls'><label>Hypothetical starting balance ({status.currency}) <input aria-label='Paper starting balance' type='number' min='0.01' step='0.01' value={balance} disabled={busy} onChange={e=>setBalance(e.target.value)}/></label>
   <button type='button' disabled={busy||parseBalance(balance)===null} onClick={()=>send('create')}>Create paper session</button></div>}
  <div className='ct-controls'>
   <button type='button' className='ct-primary' disabled={!canChange||!currentSettings||state!=='inactive'} onClick={()=>send('start')}>Start Copying</button>
   <button type='button' disabled={!canChange||state!=='active'} onClick={()=>send('pause')}>Pause Copying</button>
   <button type='button' disabled={!canChange||!currentSettings||state!=='paused'} onClick={()=>send('resume')}>Resume Copying</button>
   <button type='button' disabled={!canChange||!['inactive','active','paused'].includes(state)} onClick={()=>send('stop')}>Stop Copying</button>
   {enabled&&<button type='button' disabled={busy} onClick={()=>send('read')}>{busy?'Working…':'Refresh session status'}</button>}
  </div>
  {status?.sessionId&&!currentSettings&&<p className='ct-muted'>Saved settings changed. This paper session cannot restart.</p>}
  {state==='stopped'&&<p className='ct-muted'>Session ended. Session reset is not available yet.</p>}
  {error&&<p role='alert'>{error}</p>}
 </div>;
}
