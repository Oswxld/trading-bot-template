import React,{useEffect,useRef,useState} from 'react';
const VERSION='copy-trading-consent-v1';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const matchesAccount=(e,accountId,accountType)=>e?.accountId===accountId&&e.accountType===accountType;
const validPending=e=>e?.state==='pending'&&UUID.test(e.recordId??'')&&e.consentVersion===VERSION&&Number.isFinite(Date.parse(e.consentAt));
const validReceipt=(data,accountId,accountType)=>{
 const e=data?.enrollment;
 return data?.success===true&&data.executionEnabled===false&&matchesAccount(e,accountId,accountType)&&validPending(e)&&e.credentialStored===true;
};
const messages={
 submitting:'Verifying account and registering authorisation…',
 registered:'Authorisation registered — copying is still disabled.',
 exists:'An authorisation already exists. Check its status before registering again.',
 unknown:'Registration outcome could not be confirmed. Do not resubmit until the registration status has been checked.',
 invalid:'A valid token and current Deriv session are required.',
 rejected:'Authorisation rejected. Check the selected account and token permissions.',
 checking:'Checking authorisation status…',
 pending:'An authorisation is stored for this account. Check copying permission for its current state.',
 absent:'No pending authorisation found for this account.',
 revoking:'Revoking authorisation…',
 revoked:'Website authorisation revoked. The stored token has been removed from the current record.',
 stale:'This authorisation is no longer pending. Check the current account status again.',
 unavailable:'Authorisation status could not be verified. Check again before registering or revoking.',
 revokeUnknown:'Revocation outcome could not be confirmed. Check the current status again.'
};
export default function FollowerEnrollment({accountId,accountType,enabled=false,getSessionToken,onPendingRecordChange,masterAccountId,initialRecordId=null,onEnrollmentChanged}){
 const input=useRef(null),pending=useRef(null);
 const [consent,setConsent]=useState(false);
 const [status,setStatus]=useState(initialRecordId?'pending':'idle');
 const [recordId,setRecordId]=useState(initialRecordId);
 const [confirmRevoke,setConfirmRevoke]=useState(false);
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;if(input.current)input.current.value='';},[]);
 const busy=['submitting','checking','revoking'].includes(status);
 const retryable=['invalid','rejected'].includes(status);
 const clearDraft=()=>{if(input.current)input.current.value='';setConsent(false);setConfirmRevoke(false);};
 async function perform({action,pat,record}){
  if(pending.current)return;
  onPendingRecordChange?.(null);
  const token=getSessionToken?.();
  if(!token){clearDraft();setRecordId(null);setStatus(action==='enroll'?'invalid':'unavailable');return;}
  const controller=new AbortController();pending.current=controller;
  clearDraft();
  setStatus(action==='enroll'?'submitting':action==='revoke'?'revoking':'checking');
  const timer=setTimeout(()=>controller.abort(),35000);
  const stillCurrent=()=>pending.current===controller&&getSessionToken?.()===token;
  const failure=action==='enroll'?'unknown':action==='revoke'?'revokeUnknown':'unavailable';
  try{
   const payload=action==='enroll'?{accountId,accountType,pat,...(masterAccountId?{masterAccountId}:{}),consent:{accepted:true,version:VERSION,accountId,accountType,...(masterAccountId?{masterAccountId}:{})}}:
    {action,accountId,accountType,...(action==='revoke'?{recordId:record}:{})};
   const response=await fetch(action==='enroll'?'/api/copy-trading/enroll':'/api/copy-trading/authorization',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});
   const data=await response.json();
   if(!stillCurrent())return;
   if(controller.signal.aborted){setRecordId(null);setStatus(failure);return;}
   if(action==='enroll'){
    if(response.status===201&&validReceipt(data,accountId,accountType)&&(!masterAccountId||data.enrollment.masterAccountId===masterAccountId)){
     setRecordId(data.enrollment.recordId);onPendingRecordChange?.(data.enrollment.recordId);setStatus('registered');onEnrollmentChanged?.();
    }else{setRecordId(null);setStatus(response.status===409?'exists':[400,401,403,422].includes(response.status)?'rejected':'unknown');}
    return;
   }
   const a=data?.authorization;
   if(!response.ok||data?.success!==true||data.executionEnabled!==false||!matchesAccount(a,accountId,accountType)||a.executionAuthorized!==false){
    setRecordId(null);setStatus(failure);return;
   }
   if(action==='status'&&validPending(a)&&masterAccountId&&a.masterAccountId!==masterAccountId){setRecordId(null);setStatus('unavailable');onEnrollmentChanged?.();return;}
   if(action==='status'&&validPending(a)){setRecordId(a.recordId);onPendingRecordChange?.(a.recordId);setStatus('pending');return;}
   setRecordId(null);
   if(action==='status'&&a.state==='not_pending'){setStatus('absent');onEnrollmentChanged?.();return;}
   if(action==='revoke'&&a.recordId===record&&a.state==='revoked'&&a.credentialStored===false&&a.brokerTokenRevoked===false&&Number.isFinite(Date.parse(a.revokedAt))){setStatus('revoked');onEnrollmentChanged?.();return;}
   if(action==='revoke'&&a.recordId===record&&a.state==='not_pending'){setStatus('stale');return;}
   setStatus(failure);
  }catch{if(stillCurrent()){setRecordId(null);setStatus(failure);}}
  finally{clearTimeout(timer);if(pending.current===controller)pending.current=null;}
 }
 function submit(e){
  e.preventDefault();
  if(!enabled||!consent||status!=='idle'||pending.current)return;
  const pat=input.current?.value??'';
  if(!TOKEN.test(pat)){clearDraft();setStatus('invalid');return;}
  void perform({action:'enroll',pat});
 }
 const canRevoke=!!recordId&&['registered','pending'].includes(status);
 const canRegisterAgain=enabled&&['absent','revoked'].includes(status);
 return <section className='ct-card ct-enrollment' aria-label='Follower Authorisation'>
  <header className='ct-section-header'><h2>Follower Authorisation</h2><span className='ct-badge'>{canRevoke&&masterAccountId?'Registered':canRevoke?'Pending activation':status==='revoked'?'Revoked':!enabled?'Registration unavailable':'Not active'}</span></header>
  {!enabled&&!canRevoke&&<p className='ct-muted'>Authorisation is not available yet. Do not submit an API token.</p>}
  {enabled&&!canRevoke&&<><p>Register a separate Deriv token for the selected <strong>{accountType.toUpperCase()}</strong> account. This does not activate copying.</p>
  {accountType==='real'&&<p className='ct-real-warning'>Real-money trading can result in losses. Registering a token does not authorise any order until you separately enable copying.</p>}</>}
  {enabled&&status==='idle'&&<form onSubmit={submit} autoComplete='off'>
   <p className='ct-muted'>Use only a token you created yourself with the required trade permission. Do not submit your password or a token with withdrawal or account-management permissions. The server will verify access and encrypt the credential.</p>
   <label>Deriv trade token<input ref={input} type='password' autoComplete='off' spellCheck={false} maxLength={8192} required/></label>
   <label className='ct-consent'><input type='checkbox' checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>I consent to verification and encrypted storage of this token for copy trading on account {accountId} ({accountType.toUpperCase()}){masterAccountId?' to follow master '+masterAccountId:''}. I understand copying remains disabled until I separately activate it.</span></label>
   <div className='ct-enrollment-actions'><button type='submit' className='ct-primary' disabled={!consent}>Register authorisation</button></div>
  </form>}
  {status!=='idle'&&<div className='ct-status-message' role='status'>{messages[status]}</div>}
  {status==='revoked'&&<p className='ct-note'>This does not invalidate the original token at Deriv. Revoke it in your Deriv account too.</p>}
  <div className='ct-enrollment-actions'>
   <button type='button' disabled={busy||confirmRevoke} onClick={()=>void perform({action:'status'})}>Check authorisation</button>
   {canRevoke&&!confirmRevoke&&<button type='button' className='ct-danger' onClick={()=>setConfirmRevoke(true)}>Revoke authorisation</button>}
   {enabled&&retryable&&<button type='button' onClick={()=>{clearDraft();setStatus('idle');}}>Try again</button>}
   {canRegisterAgain&&<button type='button' onClick={()=>{clearDraft();setStatus('idle');}}>Register a new authorisation</button>}
  </div>
  {canRevoke&&confirmRevoke&&<div className='ct-revoke-confirm' role='group' aria-label='Confirm revocation'>
   <p>Remove this website's stored credential for {accountId} ({accountType.toUpperCase()})? You must register again to copy in future. This does not revoke the token at Deriv.</p>
   <div className='ct-enrollment-actions'><button type='button' className='ct-danger' onClick={()=>void perform({action:'revoke',record:recordId})}>Confirm revocation</button><button type='button' onClick={()=>setConfirmRevoke(false)}>Cancel</button></div>
  </div>}
 </section>;
}
