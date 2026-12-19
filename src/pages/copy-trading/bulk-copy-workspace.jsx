import React,{useEffect,useRef,useState} from 'react';
import MasterConsole from './master-console';
import FollowerConsole from './follower-console';

const accountIdValid=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
function validMaster(m,mode){
 return m&&uuid(m.masterId)&&accountIdValid(m.accountId)&&m.accountType===mode&&m.currency==='USD'&&
 typeof m.displayName==='string'&&m.displayName.length>=1&&m.displayName.length<=80&&
 typeof m.active==='boolean'&&typeof m.acceptingFollowers==='boolean'&&typeof m.isDefault==='boolean';
}
export function parseBulkWorkspace(data,accountId,mode){
 const w=data?.workspace;
 if(data?.success!==true||data.executionEnabled!==false||w?.accountId!==accountId||w.accountType!==mode||w.currency!=='USD'||
 !Array.isArray(w.masters)||w.masters.length>25||typeof w.hasMore!=='boolean'||!Number.isSafeInteger(w.offset)||w.offset<0||
 (w.profile!==null&&(!validMaster(w.profile,mode)||w.profile.accountId!==accountId))||
 (w.relationship!==null&&(!uuid(w.relationship?.recordId)||!validMaster(w.relationship?.master,mode)||w.relationship.master.accountId===accountId))||
 (w.profile?.active&&w.relationship)||w.masters.some(m=>!validMaster(m,mode)||!m.active||!m.acceptingFollowers))return null;
 return w;
}
export default function BulkCopyWorkspace({accountId,accountType,managementEnabled,copyModeConfigured,enrollmentEnabled,dashboardEnabled,getSessionToken,refreshRole}){
 const [workspace,setWorkspace]=useState(null),[selection,setSelection]=useState(null),[search,setSearch]=useState(''),[query,setQuery]=useState(''),
 [name,setName]=useState(''),[listing,setListing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef(null),tokenRef=useRef(getSessionToken),roleRef=useRef(refreshRole);
 tokenRef.current=getSessionToken;roleRef.current=refreshRole;
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
 async function request(action,params={}){
  if(!managementEnabled||pending.current)return;
  const token=tokenRef.current?.();
  if(!token){setWorkspace(null);setError('Sign in again to verify your Deriv account.');return;}
  const controller=new AbortController();pending.current=controller;setBusy(true);setError('');
  const timer=setTimeout(()=>controller.abort(),35000);
  try{
   const response=await fetch('/api/copy-trading/bulk-profile',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,accountId,accountType,...params})});
   const data=await response.json();
   if(controller.signal.aborted||pending.current!==controller||tokenRef.current?.()!==token)throw Error('unconfirmed');
   if(!response.ok){
    if(response.status===409)throw Error('Stop broadcasting or revoke the existing follower authorisation before changing roles.');
    if(response.status===403)throw Error('This account could not be verified as a supported USD account.');
    throw Error('Copy trading profile could not be verified. Refresh before continuing.');
   }
   if(action==='read'){
    const w=parseBulkWorkspace(data,accountId,accountType);if(!w)throw Error('Unverified profile response.');
    setWorkspace(w);setName(w.profile?.displayName??'');setListing(w.profile?.acceptingFollowers===true);
    if(w.relationship||w.profile?.active)setSelection(null);
   }else{
    const p=data?.workspace?.profile;
    if(data?.success!==true||data.executionEnabled!==false||!validMaster(p,accountType)||p.accountId!==accountId)throw Error('Profile update unconfirmed. Refresh before retrying.');
    setWorkspace(null);roleRef.current?.();
   }
  }catch(e){
   if(pending.current===controller){setError(e?.message||'Profile status unconfirmed. Refresh before retrying.');setWorkspace(null);setSelection(null);}
  }finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 }
 const load=(offset=0,q=query)=>request('read',{search:q,offset});
 useEffect(()=>{if(managementEnabled)void load(0,'');},[managementEnabled,accountId,accountType]);
 if(!managementEnabled)return <section className='ct-card ct-gate'><h1>Copy Trading</h1><p>Copy trading registration is not enabled on this website.</p></section>;
 const profile=workspace?.profile,relationship=workspace?.relationship,master=relationship?.master??selection;
 return <>
  <section className='ct-card'>
   <header className='ct-section-header'><div><h1>Copy Trading</h1><p><span className='ct-account'>{accountId}</span> · {accountType.toUpperCase()}</p></div><button type='button' disabled={busy} onClick={()=>load(workspace?.offset??0)}>{busy?'Working…':'Refresh'}</button></header>
   {error&&<p role='alert'>{error}</p>}
   {!workspace&&!error&&<p role='status'>Loading your copy trading profile…</p>}
   {workspace&&profile?.active&&<>
    <h2>Master profile</h2>
    <form className='ct-enrollment' onSubmit={e=>{e.preventDefault();void request('update',{displayName:name.trim(),acceptingFollowers:listing});}}>
     <label>Display name<input value={name} maxLength={80} required disabled={busy} onChange={e=>setName(e.target.value)}/></label>
     <label className='ct-consent'><input type='checkbox' checked={listing} disabled={busy} onChange={e=>setListing(e.target.checked)}/><span>Accept new followers in this website's {accountType} master directory.</span></label>
     <div className='ct-controls'><button className='ct-primary' type='submit' disabled={busy||!name.trim()}>Save profile</button><button type='button' disabled={busy} onClick={()=>request('deactivate')}>Leave master role</button></div>
     <p className='ct-muted'>Stop your trading bots and broadcasting before leaving the master role. Closing enrollment does not stop existing followers.</p>
    </form>
   </>}
   {workspace&&!profile?.active&&!relationship&&<>
    <h2>Become a master</h2>
    <form className='ct-enrollment' onSubmit={e=>{e.preventDefault();void request('register',{displayName:name.trim()});}}>
     <label>Master display name<input required maxLength={80} value={name} disabled={busy} onChange={e=>setName(e.target.value)} placeholder='Your trading name'/></label>
     <button className='ct-primary' type='submit' disabled={busy||!name.trim()}>Become a master</button>
     <p className='ct-muted'>Stop any running bots before registering. Registration does not start broadcasting.</p>
    </form>
   </>}
   {relationship&&<p>You are registered to follow <strong>{relationship.master.displayName}</strong>. Revoke that authorisation before choosing a different master or becoming a master.</p>}
  </section>
  {workspace&&profile?.active&&<MasterConsole accountId={accountId} accountType={accountType} dashboardEnabled={dashboardEnabled} getSessionToken={getSessionToken}/>}
  {workspace&&!profile?.active&&!relationship&&<section className='ct-card'>
   <header className='ct-section-header'><h2>Choose a master to follow</h2></header>
   <form className='ct-tools' onSubmit={e=>{e.preventDefault();setQuery(search.trim());void load(0,search.trim());}}>
    <input type='search' aria-label='Find masters' placeholder='Name or account ID' value={search} maxLength={128} onChange={e=>setSearch(e.target.value)}/><button type='submit' disabled={busy}>Search</button>
   </form>
   <div className='ct-table-scroll'><table><thead><tr><th>Master</th><th>Account</th><th>Action</th></tr></thead><tbody>
    {workspace.masters.filter(m=>m.accountId!==accountId).map(m=><tr key={m.masterId}><td>{m.displayName}{m.isDefault&&<span className='ct-badge'>Official</span>}</td><td>{m.accountId}</td><td><button type='button' disabled={busy} onClick={()=>setSelection(m)}>{selection?.masterId===m.masterId?'Selected':'Select master'}</button></td></tr>)}
    {!workspace.masters.some(m=>m.accountId!==accountId)&&<tr><td colSpan={3}>No masters accepting followers on this website.</td></tr>}
   </tbody></table></div>
   <div className='ct-controls'><button type='button' disabled={busy||workspace.offset===0} onClick={()=>load(Math.max(0,workspace.offset-25))}>Previous</button><button type='button' disabled={busy||!workspace.hasMore} onClick={()=>load(workspace.offset+25)}>Next</button></div>
  </section>}
  {workspace&&!profile?.active&&master&&<FollowerConsole key={master.masterId+':'+(relationship?.recordId??'new')} accountId={accountId} accountType={accountType}
   masterAccountId={master.accountId} masterName={master.displayName} initialRecordId={relationship?.recordId??null}
   enrollmentEnabled={enrollmentEnabled&&master.active&&master.acceptingFollowers}
   dashboardEnabled={dashboardEnabled&&!!relationship} activationAvailable={copyModeConfigured&&master.active} getSessionToken={getSessionToken}
   onEnrollmentChanged={()=>{setSelection(null);void load(workspace.offset??0);}}/>}
 </>;
}
