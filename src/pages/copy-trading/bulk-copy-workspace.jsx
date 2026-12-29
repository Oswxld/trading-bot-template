import {broadcasts} from './broadcast-session.mjs';
import React,{useEffect,useRef,useState} from 'react';
import {Icon, PersonalPanel, WorkspaceNavigation} from './workspace-navigation';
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
export default function BulkCopyWorkspace({accountId,accountType,managementEnabled,copyModeConfigured,enrollmentEnabled,dashboardEnabled,getSessionToken,refreshRole,onOpenTrader}){
 const [page,setPage]=useState(null);
 const [confirmLeave,setConfirmLeave]=useState(false);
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
    setSelection(null);
    setConfirmLeave(false);
    // An existing role determines the initial view. Switching views never changes that role.
    setPage(current=>current??(w.profile?.active?'master':w.relationship?'follow':'personal'));
   }else{
    const p=data?.workspace?.profile;
    if(data?.success!==true||data.executionEnabled!==false||!validMaster(p,accountType)||p.accountId!==accountId)throw Error('Profile update unconfirmed. Refresh before retrying.');
    if(action==='deactivate'&&!p.active)broadcasts.clear(accountId);
    setWorkspace(null);roleRef.current?.();
   }
  }catch(e){
   if(pending.current===controller){setError(e?.message||'Profile status unconfirmed. Refresh before retrying.');setWorkspace(null);setSelection(null);}
  }finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 }
 const load=(offset=0,q=query)=>request('read',{search:q,offset});
 useEffect(()=>{if(managementEnabled)void load(0,'');},[managementEnabled,accountId,accountType]);
 if(!managementEnabled)return <section className='ct-card ct-gate'><h1>Copy Trading</h1><p>Copy trading registration is not enabled on this website.</p></section>;
 const profile=workspace?.profile;
 const registered=!!profile?.active;
 const relationship=workspace?.relationship;
 const master=relationship?.master??selection;
 const directory=workspace?.masters.filter(item=>item.accountId!==accountId)??[];
 const view=page??'personal';
 function changeView(next){
  if(next===view||busy)return;
  setSelection(null);
  setConfirmLeave(false);
  setPage(next);
 }
 const account={accountId,accountType,getSessionToken};
 const profileForm=<form className='ct-enrollment ct-profile-form' onSubmit={e=>{
  e.preventDefault();
  if(!name.trim()||confirmLeave)return;
  void request(registered?'update':'register',{displayName:name.trim(),...(registered?{acceptingFollowers:listing}:{})});
 }}>
  <label>Master display name
   <input type='text' required maxLength={80} placeholder='Your trading name' value={name} disabled={busy} onChange={e=>setName(e.target.value)}/>
  </label>
  {registered&&<label className='ct-consent'>
   <input type='checkbox' checked={listing} disabled={busy} onChange={e=>setListing(e.target.checked)}/>
   <span>Accept new followers in the {accountType} directory. Existing followers keep their access if you close enrollment.</span>
  </label>}
  <div className='ct-controls'>
   <button className='ct-primary' type='submit' disabled={busy||!name.trim()||confirmLeave}>{registered?'Save profile':'Register as master'}</button>
   {registered&&!confirmLeave&&<button type='button' disabled={busy} onClick={()=>setConfirmLeave(true)}>Leave master role</button>}
  </div>
  {confirmLeave&&<div className='ct-revoke-confirm'>
   <p>Stop your bots and broadcast before leaving. Your profile will no longer be available to followers.</p>
   <div className='ct-controls'>
    <button type='button' className='ct-danger' disabled={busy} onClick={()=>request('deactivate')}>Confirm leaving</button>
    <button type='button' disabled={busy} onClick={()=>setConfirmLeave(false)}>Cancel</button>
   </div>
  </div>}
 </form>;

 return <div className='ct-hub'>
  <header className='ct-heading'>
   <h1>Copy Trading</h1>
   <div className='ct-ident'>
    <span className={'ct-pill ct-'+accountType}>{accountType.toUpperCase()}</span>
    <span className='ct-account'>{accountId}</span>
    <button aria-label='Refresh profile' title='Refresh profile' type='button' disabled={busy} onClick={()=>load(workspace?.offset??0)}>
     <Icon name='refresh'/>
    </button>
   </div>
  </header>
  {error&&<p role='alert'>{error}</p>}
  {!workspace&&!error&&<p role='status'>Loading your copy trading profile…</p>}
  {workspace&&<>
   <WorkspaceNavigation view={view} onView={changeView} registered={registered} following={!!relationship} busy={busy}/>
   {view==='personal'&&<PersonalPanel {...account} onView={changeView} following={relationship?.master.displayName} onOpenTrader={onOpenTrader}/>}
   {view==='master'&&relationship&&<section className='ct-card ct-switch'>
    <h2>You’re following {relationship.master.displayName}</h2>
    <p>Revoke your follower authorisation before registering as a master. Pausing copying keeps the authorisation in place.</p>
    <button type='button' onClick={()=>changeView('follow')}>Manage authorisation</button>
   </section>}
   {view==='master'&&!relationship&&!registered&&<section className='ct-card ct-registration'>
    <div>
     <h2>Create your master profile</h2>
     <p>Stop any running bots first. Registration alone won’t broadcast your trades.</p>
     {profileForm}
    </div>
    <aside>
     <h2>How broadcasting works</h2>
     <ol>
      <li>Choose the name followers will see.</li>
      <li>Open enrollment when you’re ready to accept followers.</li>
      <li>Start broadcasting from this tab. Followers must authorise copying separately.</li>
     </ol>
    </aside>
   </section>}
   {registered&&<div className='ct-pane' hidden={view!=='master'}>
    <details className='ct-card ct-profile'>
     <summary>Master profile <span>{profile.displayName}</span><small>{profile.acceptingFollowers?'Enrollment open':'Enrollment closed'}</small></summary>
     {profileForm}
    </details>
    <MasterConsole {...account} dashboardEnabled={dashboardEnabled}/>
   </div>}
   {view==='follow'&&registered&&<section className='ct-card ct-switch'>
    <h2>This account is a master</h2>
    <p>Stop broadcasting and leave the master role before following another trader.</p>
    <button type='button' onClick={()=>changeView('master')}>Manage master profile</button>
   </section>}
   {view==='follow'&&!registered&&!master&&<section className='ct-card ct-directory'>
    <header className='ct-section-header'>
     <div><h2>Choose a master to follow</h2><p className='ct-muted'>Selecting a trader opens setup. Copying requires your approval.</p></div>
     <form className='ct-tools' onSubmit={e=>{e.preventDefault();setQuery(search.trim());void load(0,search.trim());}}>
      <input type='search' aria-label='Find masters' placeholder='Name or account ID' value={search} maxLength={128} onChange={e=>setSearch(e.target.value)}/>
      <button type='submit' disabled={busy}>Search</button>
     </form>
    </header>
    {directory.map(m=><div className='ct-person' key={m.masterId}>
     <span className='ct-mark' aria-hidden='true'>{m.displayName.slice(0,1).toUpperCase()}</span>
     <div><strong>{m.displayName}</strong>{m.isDefault&&<span className='ct-badge'>Official</span>}<p className='ct-account'>{m.accountId}</p></div>
     <button type='button' disabled={busy} onClick={()=>setSelection(m)}>Select master</button>
    </div>)}
    {!directory.length&&<div className='ct-empty' role='status'>{query?'No matching masters. Try another name or account ID.':'No masters are accepting followers on this page.'}</div>}
    {(workspace.offset>0||workspace.hasMore)&&<div className='ct-controls'>
     <button type='button' disabled={busy||workspace.offset===0} onClick={()=>load(Math.max(0,workspace.offset-25))}>Previous</button>
     <button type='button' disabled={busy||!workspace.hasMore} onClick={()=>load(workspace.offset+25)}>Next</button>
    </div>}
   </section>}
   {!registered&&master&&<div className='ct-pane' hidden={view!=='follow'}>
    {!relationship&&<button type='button' className='ct-back' disabled={busy} onClick={()=>setSelection(null)}>← Back to traders</button>}
    {relationship&&<p>You are registered to follow <strong>{master.displayName}</strong>. Check your copying permission below.</p>}
    <FollowerConsole {...account} key={master.masterId+':'+(relationship?.recordId??'new')}
     masterAccountId={master.accountId} masterName={master.displayName} initialRecordId={relationship?.recordId??null}
     enrollmentEnabled={enrollmentEnabled&&master.active&&master.acceptingFollowers}
     dashboardEnabled={dashboardEnabled&&!!relationship} activationAvailable={copyModeConfigured&&master.active}
     onEnrollmentChanged={()=>{setSelection(null);void load(workspace.offset??0);}}/>
   </div>}
  </>}
 </div>;
}
