// Explicit read-only balance disclosure, separate from trade consent.
import {masterConfig,validAccountId} from './master-identity.mjs';
import {followerConfig} from './follower-authorization.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {getSocketUrl} from './verify-master-purchase.mjs';
import {openFollowerCredential} from './credential-vault.mjs';
const where="c.tenant_role=session_user and c.master_account_id=$1 and c.account_type=$2 and c.account_id=$3 and c.state='pending'";
const join=`left join lateral(select revision,allowed from copy_trading_private.follower_balance_shares where tenant_role=c.tenant_role and record_id=c.record_id order by revision desc limit 1) b on true`;
export const BALANCE_SHARE_READ=`select c.record_id,c.account_id,c.account_type,c.currency,coalesce(b.revision,0) as revision,coalesce(b.allowed,false) as allowed
 from copy_trading_private.follower_credentials c ${join} where ${where}`;
export const BALANCE_SHARE_WRITE=`insert into copy_trading_private.follower_balance_shares(record_id,revision,allowed)
 select c.record_id,$4::integer,$5::boolean from copy_trading_private.follower_credentials c where ${where}
 returning record_id,revision,allowed`;
export const BALANCE_SHARE_CREDENTIAL=`select c.record_id,c.account_id,c.account_type,c.currency,c.consent_version,c.credential_revision,c.credential_envelope,b.revision
 from copy_trading_private.follower_credentials c ${join} where ${where} and b.allowed and b.revision=$4::integer`;
function fail(){return Error('BALANCE_SHARING_UNAVAILABLE');}
function params(env,mode,accountId){
 const master=masterConfig(env)?.[mode];
 if(!master||!validAccountId(accountId)||accountId===master)throw fail();
 return [master,mode,accountId];
}
async function currentShare(query,values){
 const {rows}=await query(BALANCE_SHARE_READ,values);
 if(!Array.isArray(rows)||rows.length!==1)throw fail();
 const r=rows[0];if(r.account_id!==values[2]||r.account_type!==values[1]||typeof r.allowed!=='boolean'||!Number.isSafeInteger(r.revision)||r.revision<0||r.revision>2147483647)throw fail();
 return r;
}
export async function updateBalanceShare({env,query,mode,accountId,allowed,expectedRevision}){
 const values=params(env,mode,accountId),prior=await currentShare(query,values);
 if(typeof allowed!=='boolean'||!Number.isInteger(expectedRevision)||prior.revision!==expectedRevision||expectedRevision>=2147483647)throw fail();
 const {rows}=await query(BALANCE_SHARE_WRITE,[...values,expectedRevision+1,allowed]);
 if(!Array.isArray(rows)||rows.length!==1||rows[0].record_id!==prior.record_id||rows[0].revision!==expectedRevision+1||rows[0].allowed!==allowed)throw fail();
 return {allowed,revision:expectedRevision+1};
}
function readBalance(url,{socketFactory,accountId,currency}){
 return new Promise((resolve,reject)=>{
  let socket,timer,done=false;
  const finish=(err,b)=>{
   if(done)return;done=true;clearTimeout(timer);
   if(socket){for(const [n,fn] of [['open',open],['message',message],['close',error],['error',error]])try{socket.removeEventListener(n,fn);}catch{}try{socket.close();}catch{}}
   if(err)reject(err);else resolve(b);
  };
  const error=()=>finish(fail());
  const open=()=>{try{socket.send(JSON.stringify({balance:1,req_id:1}));}catch{error();}};
  const message=e=>{
   if(typeof e.data!=='string'||e.data.length>131072)return;
   let m;try{m=JSON.parse(e.data);}catch{return;}
   if(m.req_id!==1)return;
   const b=m.balance;
   if(m.error||m.msg_type!=='balance'||b?.loginid!==accountId||b.currency!==currency||typeof b.balance!=='number'||!Number.isFinite(b.balance)||b.balance<0||b.balance>Number.MAX_SAFE_INTEGER)return error();
   finish(null,{accountId,currency,balance:b.balance,asOf:new Date().toISOString()});
  };
  try{socket=socketFactory(url);timer=setTimeout(error,8000);for(const [n,fn] of [['open',open],['message',message],['close',error],['error',error]])socket.addEventListener(n,fn);}catch{error();}
 });
}
export async function readDashboardBalance({env,query,mode,accountId,role,target,accessToken,fetcher=fetch,socketFactory=url=>new WebSocket(url)}){
 let token=accessToken,scopeFetch=fetcher,prior,values;
 try{
  if(role==='master'){
   if(target===accountId)throw fail();
   values=params(env,mode,target);prior=await currentShare(query,values);if(!prior.allowed||prior.revision<1)throw fail();
   const {rows}=await query(BALANCE_SHARE_CREDENTIAL,[...values,prior.revision]);
   const r=rows?.[0],config=followerConfig(env);
   if(!config||rows.length!==1||r.record_id!==prior.record_id||r.account_id!==target||r.account_type!==mode||r.currency!==prior.currency||r.revision!==prior.revision||
    r.consent_version!=='copy-trading-consent-v1'||r.credential_revision!==1)throw fail();
   token=openFollowerCredential(r.credential_envelope,{recordId:r.record_id,accountId:r.account_id,accountType:mode,currency:r.currency,consentVersion:r.consent_version,revision:r.credential_revision},{env});
   scopeFetch=(url,opts)=>fetcher(url,{...opts,redirect:'error',headers:{...opts.headers,'Deriv-App-ID':config.appId}});
  }else if(role!=='follower'||target!==accountId)throw fail();
  const {currency}=await verifyFollowerAccountOwnership({accountId:target,accountType:mode,accessToken:token},{fetcher:scopeFetch,requireCurrency:true});
  if(prior&&prior.currency!==currency)throw fail();
  const url=await getSocketUrl(target,token,mode,scopeFetch);
  const result=await readBalance(url,{socketFactory,accountId:target,currency});
  if(prior){const next=await currentShare(query,values);if(!next.allowed||next.record_id!==prior.record_id||next.revision!==prior.revision)throw fail();}
  return result;
 }finally{token=undefined;}
}
