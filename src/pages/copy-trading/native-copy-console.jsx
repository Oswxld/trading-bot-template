import React,{useEffect,useRef,useState} from 'react';

const tokenGuide='https://legacy-docs.deriv.com/docs/account-setup';
const validToken=value=>typeof value==='string'&&/^[\w-]{1,128}$/.test(value)&&value!=='MULTI';
const validShareToken=value=>typeof value==='string'&&/^[\w-]{15,32}$/.test(value);
const validId=value=>typeof value==='string'&&/^[A-Za-z]+[0-9]+$/.test(value)&&value.length<=64;
const fail=code=>{throw Object.assign(new Error(code),{code});};
const errorMessages={
 LEGACY_TOKEN_REJECTED:'Deriv did not accept this legacy token. Create a legacy token for the intended account.',
 LEGACY_SCOPE_REQUIRED:'Use a dedicated legacy management token with Read and Admin permissions.',
 LEGACY_MANAGEMENT_SCOPE_EXCESS:'Create a separate management token without Trade or Payments permissions.',
 LEGACY_REAL_ACCOUNT_REQUIRED:'Native master setup currently requires an eligible real Options account.',
 LEGACY_ACCOUNT_MISMATCH:'The token belongs to a different account. Check the account on Deriv.',
 LEGACY_ACCOUNT_UNVERIFIED:'Deriv account identity could not be verified.',
 LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED:'Use a separate token with only Read permission. Never share your management token.',
 LEGACY_MASTER_NOT_ACCEPTING_COPIERS:'Deriv has not confirmed that this account allows copiers.',
 LEGACY_ROLE_CONFLICT:'Stop your existing copy relationships before becoming a master.',
 LEGACY_LINKS_DISABLED:'New native copy links are not enabled on this website yet.',
 LEGACY_CHANGE_UNCONFIRMED:'Deriv did not confirm the change. Refresh status before making another change.',
 LEGACY_REQUEST_REJECTED:'Deriv rejected the request. Refresh status or check your account settings.',
 LEGACY_SESSION_CHANGED:'Your website session changed. Reconnect the legacy account.'
};
const describe=error=>errorMessages[error?.code]||'Deriv status could not be verified. Check your legacy connection and try again.';

function parseAccount(data){
 if(!validId(data?.accountId)||!['real','demo'].includes(data.accountType)||typeof data.currency!=='string'||
 !/^[A-Z0-9]{2,12}$/.test(data.currency)||!Array.isArray(data.scopes)||!data.scopes.every(s=>typeof s==='string'))fail('LEGACY_ACCOUNT_UNVERIFIED');
 return {accountId:data.accountId,accountType:data.accountType,currency:data.currency,scopes:data.scopes};
}
function sameAccount(a,b){return a.accountId===b.accountId&&a.accountType===b.accountType&&a.currency===b.currency;}
function parseStatus(data,account){
 const verified=parseAccount(data.account);
 if(!sameAccount(verified,account))fail('LEGACY_ACCOUNT_MISMATCH');
 if(!verified.scopes.includes('read')||!verified.scopes.includes('admin'))fail('LEGACY_SCOPE_REQUIRED');
 if(typeof data.allowCopiers!=='boolean'||typeof data.linksEnabled!=='boolean'||!Array.isArray(data.copiers)||!Array.isArray(data.traders)||
 ![...data.copiers,...data.traders].every(row=>validId(row?.accountId)))fail('LEGACY_RESPONSE_INVALID');
 return {account:verified,allowCopiers:data.allowCopiers,linksEnabled:data.linksEnabled,
  copiers:data.copiers.map(row=>row.accountId),traders:data.traders.map(row=>row.accountId)};
}
async function nativeRequest(privateToken,body,signal){
 const response=await fetch('/api/copy-trading/native',{
  method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal,
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+privateToken},body:JSON.stringify(body)
 });
 const data=await response.json();
 if(!response.ok||data?.success!==true||data.provider!=='legacy-native')fail(data?.code||'LEGACY_RESPONSE_INVALID');
 return data;
}

export default function NativeCopyConsole({available,siteAccountId,getSessionToken}){
 const [mode,setMode]=useState('choose');
 const [draft,setDraft]=useState('');
 const [account,setAccount]=useState(null);
 const [status,setStatus]=useState(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [consent,setConsent]=useState(false);
 const [shareDraft,setShareDraft]=useState('');
 const [shareVerified,setShareVerified]=useState(false);
 const [stats,setStats]=useState(null);
 // No tokens in localStorage, sessionStorage, URLs, application auth state,
 // or broker data rendered by the dashboard. Forget them on disconnect/unmount.
 const credential=useRef('');
 const shareable=useRef('');
 const pending=useRef(null);
 const mounted=useRef(false);
 useEffect(()=>{
  mounted.current=true;
  return()=>{
   mounted.current=false;
   pending.current?.abort();pending.current=null;
   credential.current='';shareable.current='';
  };
 },[]);
 const clearShare=()=>{shareable.current='';setShareDraft('');setShareVerified(false);};
 const reset=()=>{
  pending.current?.abort();pending.current=null;
  credential.current='';clearShare();setDraft('');setAccount(null);setStatus(null);setStats(null);
  setConsent(false);setBusy(false);setError('');setNotice('');setMode('choose');
 };
 const run=async task=>{
  if(pending.current)return;
  const siteSession=getSessionToken();
  if(!siteSession){reset();setError(errorMessages.LEGACY_SESSION_CHANGED);return;}
  const controller=new AbortController();pending.current=controller;
  const current=()=>mounted.current&&pending.current===controller&&!controller.signal.aborted;
  const request=async(token,body)=>{
   if(!current()||getSessionToken()!==siteSession)fail('LEGACY_SESSION_CHANGED');
   const data=await nativeRequest(token,body,controller.signal);
   if(!current()||getSessionToken()!==siteSession)fail('LEGACY_SESSION_CHANGED');
   return data;
  };
  setBusy(true);setError('');setNotice('');
  try{await task(request);}
  catch(e){if(current()){
   if(e?.code==='LEGACY_SESSION_CHANGED'){reset();setError(errorMessages.LEGACY_SESSION_CHANGED);}
   else setError(describe(e));
  }}
  finally{if(current()){pending.current=null;setBusy(false);}}
 };
 const connect=e=>{
  e.preventDefault();
  if(!available||!validToken(draft.trim())||busy)return;
  const token=draft.trim();setDraft('');
  void run(async request=>{
   const connected=parseAccount((await request(token,{action:'connect'})).account);
   if(connected.accountType!=='real')fail('LEGACY_REAL_ACCOUNT_REQUIRED');
   if(!connected.scopes.includes('read')||!connected.scopes.includes('admin'))fail('LEGACY_SCOPE_REQUIRED');
   if(connected.scopes.some(s=>s==='trade'||s==='payments'))fail('LEGACY_MANAGEMENT_SCOPE_EXCESS');
   const state=parseStatus(await request(token,{action:'status',accountId:connected.accountId}),connected);
   credential.current=token;setAccount(state.account);setStatus(state);setMode('master');
  });
 };
 const refresh=()=>void run(async request=>{
  setStatus(null);setStats(null);setConsent(false);clearShare();
  setStatus(parseStatus(await request(credential.current,{action:'status',accountId:account.accountId}),account));
 });
 const setAllowed=allowed=>{
  if(!status||busy||allowed&&(!status.linksEnabled||status.traders.length||!consent))return;
  void run(async request=>{
   // No repeat change until a fresh broker status is obtained.
   setStatus(null);setConsent(false);setStats(null);clearShare();
   const receipt=await request(credential.current,{action:'set-allow-copiers',accountId:account.accountId,allowCopiers:allowed});
   if(receipt.accountId!==account.accountId||receipt.allowCopiers!==allowed||typeof receipt.changed!=='boolean')fail('LEGACY_CHANGE_UNCONFIRMED');
   const next=parseStatus(await request(credential.current,{action:'status',accountId:account.accountId}),account);
   if(next.allowCopiers!==allowed)fail('LEGACY_CHANGE_UNCONFIRMED');
   setStatus(next);
   setNotice(allowed?'Deriv confirmed Allow Copiers is enabled.':'Deriv confirmed Allow Copiers is disabled.');
  });
 };
 const verifyShare=e=>{
  e.preventDefault();
  const candidate=shareDraft.trim();
  if(busy||!status?.linksEnabled||!status.allowCopiers||!validShareToken(candidate))return;
  clearShare();
  void run(async request=>{
   if(candidate===credential.current)fail('LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED');
   const verified=await request(credential.current,{action:'verify-master-token',accountId:account.accountId,masterToken:candidate});
   if(verified.readOnly!==true||!verified.master||!sameAccount(verified.master,account))fail('LEGACY_ACCOUNT_MISMATCH');
   shareable.current=candidate;setShareVerified(true);
   setNotice('Read-only master token verified for this account.');
  });
 };
 const copyShare=async()=>{
  if(busy||!shareVerified||!shareable.current||!status?.allowCopiers||!status.linksEnabled||!getSessionToken())return;
  if(!navigator.clipboard?.writeText){setError('Clipboard access is unavailable. Use your original read-only token from Deriv.');return;}
  try{await navigator.clipboard.writeText(shareable.current);if(mounted.current){setNotice('Read-only master token copied. Share it only with intended followers.');setError('');}}
  catch{if(mounted.current)setError('Clipboard access is unavailable. Use your original read-only token from Deriv.');}
 };
 const loadStats=()=>void run(async request=>{
  setStats(null);
  const result=await request(credential.current,{action:'statistics',accountId:account.accountId,traderId:account.accountId});
  if(result.traderId!==account.accountId||!Number.isInteger(result.statistics?.total_trades)||result.statistics.total_trades<0)fail('LEGACY_RESPONSE_INVALID');
  setStats({total:result.statistics.total_trades});
 });
 if(!available)return <section className='ct-card ct-gate'><h1>Copy Trading</h1><p>Native Deriv copy trading is not configured on this website.</p></section>;
 return <div className='ct-native'>
  <header className='ct-card ct-native-header'><div className='ct-master-identity'><span className='ct-mark' aria-hidden='true'>⇄</span><div><h1>Copy Trading</h1><p>Deriv native Options copying</p></div></div>
   {mode!=='choose'&&<button type='button' onClick={reset}>{account?'Disconnect legacy account':'Back'}</button>}
  </header>
  {error&&<p className='ct-card ct-native-error' role='alert'>{error}</p>}
  {notice&&<p className='ct-card ct-native-notice' role='status'>{notice}</p>}
  {mode==='choose'?<div className='ct-native-roles'>
   <section className='ct-card ct-native-panel'><span className='ct-mark' aria-hidden='true'>↗</span><h2>Become a Master</h2><p>Allow followers to copy eligible trades from your legacy Deriv account.</p><button type='button' className='ct-primary' onClick={()=>{setError('');setMode('connect');}}>Become a Master</button></section>
   <section className='ct-card ct-native-panel'><span className='ct-mark' aria-hidden='true'>◎</span><h2>Become a Follower</h2><p>Follow a master's trades. Follower setup is not available yet.</p><button type='button' disabled>Become a Follower</button></section>
  </div>:mode==='connect'?<section className='ct-card ct-native-panel ct-native-connect'>
   <h2>Connect master account</h2><p>Connect an eligible real legacy Options account. Your website login is not automatically a legacy account.</p>
   <p>Create a dedicated token with <strong>Read and Admin</strong> permissions on Deriv. Do not add Trade or Payments permissions for this management connection.</p>
   <a href={tokenGuide} target='_blank' rel='noopener noreferrer'>Deriv legacy API token instructions ↗</a>
   <form className='ct-native-form' onSubmit={connect}>
    <label>Private legacy management token<input type='password' autoComplete='off' spellCheck={false} maxLength={128} value={draft} onChange={e=>setDraft(e.target.value)} disabled={busy}/></label>
    <p className='ct-note'>Admin permission can change account settings. This token is used only for the current connection and is never the token you share with followers.</p>
    <button className='ct-primary' type='submit' disabled={busy||!validToken(draft.trim())}>{busy?'Verifying with Deriv…':'Connect legacy account'}</button>
   </form>
  </section>:<div className='ct-native-dashboard'>
   <section className='ct-card ct-native-panel'>
    <header className='ct-section-header'><h2>Master Trader</h2><span className='ct-badge ct-status'><i/>{status?status.allowCopiers?'Allow Copiers enabled':'Allow Copiers disabled':'Status not verified'}</span></header>
    <p><span className='ct-badge'>REAL</span> <strong className='ct-account'>{account.accountId}</strong> · {account.currency} · Legacy Options</p>
    <p className='ct-note'>Website account: {siteAccountId}. Legacy account verified separately by Deriv.</p>
    <button type='button' onClick={refresh} disabled={busy}>{busy?'Checking Deriv…':'Refresh status'}</button>
    {!status?<p>Refresh status before changing master settings.</p>:<>
     {!status.linksEnabled&&<p className='ct-risk-note'>New native copy links are disabled until legacy compatibility is verified.</p>}
     {status.traders.length>0&&<p className='ct-risk-note'>This account follows {status.traders.length} master(s). Stop existing copying on Deriv before enabling master mode.</p>}
     {status.allowCopiers?<><button type='button' disabled={busy} onClick={()=>setAllowed(false)}>Disable Allow Copiers</button><p className='ct-note'>Disabling this setting does not confirm that existing copy relationships or open contracts have ended.</p></>:<>
      <label className='ct-native-consent'><input type='checkbox' checked={consent} disabled={busy||!status.linksEnabled||status.traders.length>0} onChange={e=>setConsent(e.target.checked)}/>I understand that eligible future trades may be copied by subscribers through Deriv.</label>
      <button type='button' className='ct-primary' onClick={()=>setAllowed(true)} disabled={busy||!status.linksEnabled||status.traders.length>0||!consent}>Enable Allow Copiers</button>
     </>}
    </>}
   </section>
   <section className='ct-card ct-native-panel'>
    <h2>Share master token</h2>
    <p>Create a separate legacy token for this account with <strong>Read only</strong>. Never share your private management token.</p>
    <a href={tokenGuide} target='_blank' rel='noopener noreferrer'>Deriv read-only token instructions ↗</a>
    {status?.allowCopiers&&status.linksEnabled?<form className='ct-native-form' onSubmit={verifyShare}>
     <label>Read-only master token<input type='password' autoComplete='off' spellCheck={false} maxLength={32} value={shareDraft} disabled={busy} onChange={e=>{shareable.current='';setShareVerified(false);setShareDraft(e.target.value);setNotice('');}}/></label>
     <button type='submit' disabled={busy||!validShareToken(shareDraft.trim())}>Verify master token</button>
     {shareVerified&&<button type='button' className='ct-primary' disabled={busy} onClick={copyShare}>Copy verified master token</button>}
    </form>:<p className='ct-note'>Enable Allow Copiers and native link availability before sharing a token here.</p>}
   </section>
   <section className='ct-card ct-native-panel'>
    <header className='ct-section-header'><h2>Followers</h2><span className='ct-badge'>{status?status.copiers.length+' listed':'Not loaded'}</span></header>
    {status?.copiers.length?<div className='ct-table-scroll'><table><thead><tr><th scope='col'>Deriv account</th></tr></thead><tbody>{status.copiers.map(id=><tr key={id}><td className='ct-account'>{id}</td></tr>)}</tbody></table></div>:<p className='ct-empty'>{status?'No copiers returned by Deriv.':'Refresh status to load followers.'}</p>}
   </section>
   <section className='ct-card ct-native-panel'>
    <h2>Master performance</h2><div className='ct-report-summary'><div><span>Total trades reported by Deriv</span><strong>{stats?.total??'—'}</strong></div></div>
    <button type='button' onClick={loadStats} disabled={busy||!status?.allowCopiers}>Load performance</button>
   </section>
  </div>}
 </div>;
}
