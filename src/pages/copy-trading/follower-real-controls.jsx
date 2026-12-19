import React,{useEffect,useRef,useState} from 'react';
const VERSION='real-copy-consent-v1';
const states=['inactive','active','paused','stopped'];
const revision=v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647;
function parse(data,accountId,recordId,accountType){
 const c=data?.control;
 if(data?.success!==true||data.executionEnabled!==false||c?.executionEnabled!==false||
 c.accountType!==accountType||c.accountId!==accountId||c.recordId!==recordId||!states.includes(c.state)||
 !revision(c.revision)||typeof c.consentCurrent!=='boolean'||!['pending','revoked'].includes(c.enrollmentState)||
 (c.settingsRevision!==null&&(!revision(c.settingsRevision)||c.settingsRevision===0)))return null;
 return c;
}
export default function FollowerRealControls({accountId,recordId,getSessionToken,accountType='real',masterAccountId,activationAvailable=true}){
 const demo=accountType==='demo';
 const [status,setStatus]=useState(null),[accepted,setAccepted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef(null);
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
 const eligible=!!recordId&&!busy;
 const canActivate=activationAvailable&&eligible&&status?.enrollmentState==='pending'&&status.settingsRevision!==null&&accepted;
 async function send(action){
  if(!eligible||pending.current||(action!=='read'&&!status))return;
  const activate=action==='start'||action==='resume';
  if(activate&&!canActivate)return;
  const token=getSessionToken?.();
  if(!token){setStatus(null);setError('Session changed. Sign in again.');return;}
  const payload={accountId,accountType,recordId,action};
  if(action!=='read')payload.expectedRevision=status.revision;
  if(activate)Object.assign(payload,{expectedSettingsRevision:status.settingsRevision,consentVersion:demo?'demo-copy-consent-v1':VERSION,accepted:true});
  const controller=new AbortController();pending.current=controller;
  const timer=setTimeout(()=>controller.abort(),35000);
  setAccepted(false);setError('');setBusy(true);
  try{
   const response=await fetch(demo?'/api/copy-trading/demo-consent':'/api/copy-trading/real-consent',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});
   const next=response.ok?parse(await response.json(),accountId,recordId,accountType):null;
   if(pending.current!==controller)return;
   if(!next||controller.signal.aborted||getSessionToken?.()!==token||
     (action!=='read'&&next.revision!==payload.expectedRevision+1))throw Error('unconfirmed status');
   setStatus(next);
  }catch{if(pending.current===controller){setStatus(null);setError((demo?'Demo':'Real')+'-copy permission status unconfirmed. Refresh before retrying.');}}
  finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 }
 const state=status?.state;
 return <div className='ct-real-copy-controls'>
  <p className='ct-muted' role='status'>{demo?'Demo-copy':'Real-copy'} permission: {!recordId?'Register and check account authorisation first.':!state?'Not loaded':state==='active'?(status.consentCurrent?'Saved and current':'Outdated — pause and renew permission'):state}.</p>
  <p className='ct-real-warning'>{masterAccountId?(demo?'Demo copying uses virtual Deriv funds.':'Real-money copying can cause losses.')+' Copying requires an active master broadcast and current permission. Stopping does not cancel an order already submitted.':demo?'Demo copying uses virtual funds in your Deriv demo account. Permission alone does not activate broker order execution.':'Real-money automatic copying may cause losses. Permission alone does not activate broker order execution.'}</p>
  {masterAccountId&&!activationAvailable&&<p className='ct-muted'>Copy execution is unavailable for this account or master. You can still pause or stop saved permission.</p>}
  {status&&status.enrollmentState==='pending'&&['inactive','paused','stopped'].includes(state)&&status.settingsRevision!==null&&<label className='ct-consent'>
   <input type='checkbox' checked={accepted} disabled={busy||!activationAvailable} onChange={e=>setAccepted(e.target.checked)}/>
   <span>I explicitly authorise {demo?'Deriv demo':'real-money'} copying for account {accountId}{masterAccountId?' following master '+masterAccountId:''} when the execution service is enabled, using my current saved stake and risk settings. I understand actual trade outcomes may differ from the master.</span>
  </label>}
  <div className='ct-controls'>
   <button type='button' className='ct-primary' disabled={!canActivate||!['inactive','stopped'].includes(state)} onClick={()=>send('start')}>{demo||masterAccountId?'Start Copying':'Authorise real copying'}</button>
   <button type='button' disabled={!eligible||state!=='active'} onClick={()=>send('pause')}>{demo||masterAccountId?'Pause Copying':'Pause permission'}</button>
   <button type='button' disabled={!canActivate||state!=='paused'} onClick={()=>send('resume')}>{demo||masterAccountId?'Resume Copying':'Renew permission'}</button>
   <button type='button' disabled={!eligible||!['active','paused'].includes(state)} onClick={()=>send('stop')}>{demo||masterAccountId?'Stop Copying':'Stop permission'}</button>
   <button type='button' disabled={!eligible} onClick={()=>send('read')}>{busy?'Working…':'Refresh permission'}</button>
  </div>
  {error&&<p role='alert'>{error}</p>}
 </div>;
}
