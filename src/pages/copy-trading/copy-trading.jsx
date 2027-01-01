import React,{useEffect,useMemo,useState} from 'react';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {isAdminTestRequested} from '@/services/admin-test-kit';
import MasterConsole from './master-console';
import FollowerConsole from './follower-console';
import BulkCopyWorkspace from './bulk-copy-workspace';
import NativeCopyConsole from './native-copy-console';
import './copy-trading.scss';
import './workspace.css';

export function parseCopyRole(data){
 if(data?.success!==true||data.executionEnabled!==false)return null;
 if(data.provider==='legacy-native')return data.enabled===false&&typeof data.nativeConnectionAvailable==='boolean'
  ?{enabled:false,provider:'legacy-native',nativeConnectionAvailable:data.nativeConnectionAvailable}:null;
 if(data.provider==='bulk')return data.enabled===true&&['master','follower'].includes(data.role)&&['real','demo'].includes(data.accountType)&&typeof data.managementEnabled==='boolean'
  ?{provider:'bulk',enabled:true,role:data.role,accountType:data.accountType,managementEnabled:data.managementEnabled,copyModeConfigured:data.copyModeConfigured===true,enrollmentEnabled:data.enrollmentEnabled===true,dashboardEnabled:data.dashboardEnabled===true}:null;
 if(data.enabled===false)return {enabled:false};
 if(data.enabled===true&&['master','follower'].includes(data.role)&&['real','demo'].includes(data.accountType))
  return {enabled:true,role:data.role,accountType:data.accountType,enrollmentEnabled:data.role==='follower'&&data.enrollmentEnabled===true,...(data.dashboardEnabled===true?{dashboardEnabled:true}:{})};
 return null;
}
export default function CopyTrading({accountId,authorized,onLogin,onOpenTrader}){
 const simulated=isAdminTestRequested()||/_ADMIN_TEST$/i.test(accountId||'');
 const auth=authorized&&!simulated?OAuthTokenExchangeService.getAuthInfo():null;
 const token=auth?.access_token||'';
 const ready=Boolean(authorized&&accountId&&token&&!simulated);
 const [attempt,setAttempt]=useState(0);
 // A new account or OAuth session invalidates any prior verified role immediately.
 const session=useMemo(()=>({accountId,ready,token,expiresAt:auth?.expires_at,attempt}),[accountId,ready,token,auth?.expires_at,attempt]);
 const [result,setResult]=useState(null);
 useEffect(()=>{
  if(!ready)return;
  const controller=new AbortController();
  const run=async()=>{
   let role=null,diagnostic='';
   try{
    const response=await fetch('/api/copy-trading/role',{method:'POST',cache:'no-store',credentials:'same-origin',signal:controller.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({accountId})});
    const payload=await response.json().catch(()=>null);
    if(response.ok)role=parseCopyRole(payload);
    const allowed=['FORBIDDEN','BAD_REQUEST','GENUINE_SESSION_REQUIRED','ACCOUNT_NOT_VERIFIED','COPY_DATABASE_UNAVAILABLE','COPY_DATABASE_ROLE_UNSAFE','COPY_DATABASE_AUTH_FAILED','COPY_DATABASE_TLS_FAILED','COPY_DATABASE_CONNECTION_FAILED','COPY_DATABASE_SCHEMA_FAILED','COPY_SITE_BINDING_MISMATCH','COPY_BROKER_VERIFICATION_UNAVAILABLE','COPY_CONFIGURATION_UNAVAILABLE'];
    if(!role)diagnostic=allowed.includes(payload?.code)?payload.code:'COPY_RESPONSE_UNAVAILABLE';
   }catch{diagnostic='COPY_RESPONSE_UNAVAILABLE';}
   if(!controller.signal.aborted&&!isAdminTestRequested()&&OAuthTokenExchangeService.getAuthInfo()?.access_token===token)
    setResult({session,role,diagnostic});
  };
  void run();
  return()=>controller.abort();
 },[session]);
 const current=ready&&result?.session===session?result:null;
 const getSessionToken=()=>!isAdminTestRequested()&&OAuthTokenExchangeService.getAuthInfo()?.access_token===token?token:null;
 return <section className='copy-trading' aria-label='Copy Trading'>
  {current?.role?.provider==='legacy-native'?<NativeCopyConsole key={accountId} available={current.role.nativeConnectionAvailable} siteAccountId={accountId} getSessionToken={getSessionToken}/>:current?.role?.provider==='bulk'?<BulkCopyWorkspace onOpenTrader={onOpenTrader} key={accountId+':'+current.role.accountType} accountId={accountId} accountType={current.role.accountType} managementEnabled={current.role.managementEnabled} copyModeConfigured={current.role.copyModeConfigured} enrollmentEnabled={current.role.enrollmentEnabled} dashboardEnabled={current.role.dashboardEnabled} getSessionToken={getSessionToken} refreshRole={()=>setAttempt(a=>a+1)}/>:current?.role?.enabled&&current.role.role==='master'?<MasterConsole key={accountId+':'+current.role.accountType} accountId={accountId} accountType={current.role.accountType} dashboardEnabled={current.role.dashboardEnabled===true} getSessionToken={getSessionToken}/>:current?.role?.enabled&&current.role.role==='follower'?<FollowerConsole key={accountId+':'+current.role.accountType} accountId={accountId} accountType={current.role.accountType} enrollmentEnabled={current.role.enrollmentEnabled} dashboardEnabled={current.role.dashboardEnabled===true} getSessionToken={getSessionToken}/>:<div className='ct-card ct-gate'>
   <span className='ct-mark' aria-hidden='true'>▣</span>
   <h1>Copy Trading</h1>
   {simulated?<p>Copy Trading is unavailable in Admin Test Kit.</p>:!ready?<><p>Sign in with your Deriv account to verify your access.</p><button type='button' className='ct-primary' onClick={onLogin}>Sign in with Deriv</button></>:!current?<p role='status'>Verifying your Deriv account…</p>:!current.role?<><p role='alert'>Account verification unavailable.</p>{current.diagnostic&&<p>Reference: {current.diagnostic}</p>}<button type='button' onClick={()=>setAttempt(a=>a+1)}>Retry verification</button></>:!current.role.enabled?<p>Copy Trading is not configured on this website.</p>:<p>Copy Trading access unavailable.</p>}
  </div>}
 </section>;
}

