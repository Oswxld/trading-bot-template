// Server-side authority for copy-trading account roles.
// A role is NOT a trade authorization. Future mutations must independently
// verify the session, consent, account type and execution policy.
import {bulkMasterBinding} from './bulk-master-context.mjs';
import {customCopySelected,bulkCopySelected} from './copy-provider.mjs';
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const accountsUrl='https://api.derivws.com/trading/v1/options/accounts';
const error=code=>Object.assign(new Error(code),{code});
export const validAccountId=id=>typeof id==='string'&&ACCOUNT.test(id)&&!/_ADMIN_TEST$/i.test(id);

export function masterConfig(env=process.env){
 if(bulkCopySelected(env)){
  const scoped=bulkMasterBinding(env);
  return scoped?Object.freeze({[scoped.mode]:scoped.accountId}):null;
 }
 if(!customCopySelected(env))return null;
 const real=env.COPY_TRADING_MASTER_REAL_ACCOUNT?.trim();
 const demo=env.COPY_TRADING_MASTER_DEMO_ACCOUNT?.trim();
 if(!validAccountId(real)||!validAccountId(demo)||real.toUpperCase()===demo.toUpperCase())return null;
 return Object.freeze({real,demo});
}

export async function verifyCopyRole({accountId,accessToken},{env=process.env,fetcher=fetch}={}){
 const config=masterConfig(env);
 if(!config)throw error('COPY_TRADING_DISABLED');
 if(!validAccountId(accountId)||typeof accessToken!=='string'||!TOKEN.test(accessToken))throw error('GENUINE_SESSION_REQUIRED');
 let response,data;
 try{
  response=await fetcher(accountsUrl,{
   method:'GET',headers:{Authorization:'Bearer '+accessToken,Accept:'application/json'},
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)
  });
  if(response.status===401||response.status===403)throw error('GENUINE_SESSION_REQUIRED');
  if(!response.ok)throw error('ACCOUNT_VERIFICATION_UNAVAILABLE');
  data=await response.json();
 }catch(e){throw error(e?.code==='GENUINE_SESSION_REQUIRED'?e.code:'ACCOUNT_VERIFICATION_UNAVAILABLE');}
 if(!Array.isArray(data?.data))throw error('ACCOUNT_VERIFICATION_UNAVAILABLE');
 const matches=data.data.filter(a=>a?.account_id===accountId);
 if(matches.length!==1||!['real','demo'].includes(matches[0]?.account_type))throw error('ACCOUNT_NOT_VERIFIED');
 const accountType=matches[0].account_type;
 // A configured ID with a mismatched broker type must never be promoted.
 if((accountId===config.real&&accountType!=='real')||(accountId===config.demo&&accountType!=='demo'))throw error('MASTER_TYPE_MISMATCH');
 return Object.freeze({role:accountId===config[accountType]?'master':'follower',accountType});
}
