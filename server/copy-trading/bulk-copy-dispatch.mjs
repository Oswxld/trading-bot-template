// Deriv Beta Bulk Purchase adapter. One provider, one dispatch attempt per
// reserved follower. Never retry an ambiguous purchase or fall back to buy.
import {bulkMasterScope,bulkMasterCurrent,bulkModeEnabled} from './bulk-master-context.mjs';
import {masterConfig,validAccountId} from './master-identity.mjs';
import {followerConfig} from './follower-authorization.mjs';
import {masterBroadcastGate,dispatchConfigured} from './broker-master-broadcast.mjs';
import {createDemoCopyStore} from './demo-copy-orders.mjs';
import {createRealCopyStore} from './real-copy-orders.mjs';
import {verifyMasterPurchase} from './verify-master-purchase.mjs';
import {verifyFollowerContract} from './verify-follower-contract.mjs';
import {dispatchCopyCandidates} from './copy-dispatch-scheduler.mjs';

const LIMIT=100;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const types=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const barriers=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const safeId=v=>['string','number'].includes(typeof v)&&/^[1-9]\d{0,15}$/.test(String(v))&&Number.isSafeInteger(Number(v));
const result=(mode,state,extra={})=>Object.freeze({state,accountType:mode,retryAllowed:false,...extra});
export function planBulkBatches(candidates){
 const groups=new Map(),seen=new Set();
 for(const c of candidates){
  const key=c?.accountId?.toUpperCase();
  if(!validAccountId(c?.accountId)||seen.has(key)||!Number.isSafeInteger(c.stakeMinor)||c.stakeMinor<1||c.stakeMinor>100000000||
   typeof c.currency!=='string'||!/^[A-Z0-9]{2,12}$/.test(c.currency))throw Error('BULK_CANDIDATES_INVALID');
  seen.add(key);
  const group=JSON.stringify([c.currency,c.stakeMinor]);
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group).push(c);
 }
 const batches=[];
 for(const group of groups.values())for(let i=0;i<group.length;i+=LIMIT)batches.push(group.slice(i,i+LIMIT));
 return batches;
}
function parameters(r){
 if(!types.has(r.contractType)||typeof r.market!=='string'||!/^[A-Za-z0-9_]{1,40}$/.test(r.market)||
 !Number.isSafeInteger(r.duration)||r.duration<1||r.duration>10||
 (barriers.has(r.contractType)?typeof r.barrier!=='string'||! /^[0-9]$/.test(r.barrier)||(r.contractType==='DIGITOVER'&&r.barrier==='9')||(r.contractType==='DIGITUNDER'&&r.barrier==='0'):r.barrier!==null))throw Error('BULK_TERMS_INVALID');
 return {contract_type:r.contractType,underlying_symbol:r.market,currency:r.currency,amount:r.stakeMinor/100,
  basis:'stake',duration:r.duration,duration_unit:'t',...(r.barrier===null?{}:{barrier:r.barrier})};
}
// Accept only unambiguous account-level receipts. Missing/duplicate/malformed
// responses remain unresolved; a 2xx by itself never confirms a purchase.
export function correlateBulkTransactions(data,ready){
 const rows=data?.data?.transactions;
 const receipts=new Map(),seen=new Set(),duplicates=new Set(),contractIds=new Set(),transactionIds=new Set();
 if(!Array.isArray(rows)||rows.length>LIMIT)return receipts;
 const requested=new Map(ready.map(({reservation:r})=>[r.accountId,r]));
 for(const row of rows){
  const r=requested.get(row?.account_id);
  if(!r)continue;
  if(seen.has(r.accountId)){duplicates.add(r.accountId);continue;}
  seen.add(r.accountId);
  if(row.error||!safeId(row.contract_id)||!safeId(row.transaction_id)||!['number','string'].includes(typeof row.buy_price)||Number(row.buy_price)!==r.stakeMinor/100)continue;
  const contractId=String(row.contract_id),transactionId=String(row.transaction_id);
  if(contractIds.has(contractId)||transactionIds.has(transactionId))return new Map();
  contractIds.add(contractId);transactionIds.add(transactionId);
  receipts.set(r.accountId,{contractId,transactionId});
 }
 for(const id of duplicates)receipts.delete(id);
 return receipts;
}
function accountFetch(fetcher,accountId,appId){
 return (url,opts)=>{
  const u=new URL(url);
  if(u.origin!=='https://api.derivws.com'||!['/trading/v1/options/accounts','/trading/v1/options/accounts/'+encodeURIComponent(accountId)+'/otp'].includes(u.pathname)||u.search||u.hash)
   throw Error('BULK_LOOKUP_URL_INVALID');
  return fetcher(url,{...opts,redirect:'error',headers:{...opts.headers,'Deriv-App-ID':appId}});
 };
}
export async function executeBulkCopyFromMaster({receipt,masterAccessToken,current=()=>true},{
 env=process.env,query,fetcher=fetch,socketFactory,clock=Date.now,timeoutMs=8000,
 createStore,verifyMaster=verifyMasterPurchase,verifyFollower=verifyFollowerContract
}={}){
 const mode=receipt?.accountType,scope=bulkMasterScope(env),master=masterConfig(env)?.[mode],follower=followerConfig(env);
 const active=()=>bulkModeEnabled(env,mode)&&dispatchConfigured(env,mode)&&current();
 if(!scope||scope.mode!==mode||!master||!follower||typeof query!=='function'||!active()||
 receipt?.transportCorrelated!==true||receipt.hint?.accountId!==master||receipt.hint?.currency!==scope.currency||
 !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)return result(mode,'disabled_or_ineligible');
 const fresh=()=>active()&&Number.isSafeInteger(receipt.observedAt)&&clock()>=receipt.observedAt&&clock()-receipt.observedAt<=20000;
 if(!fresh())return result(mode,'stale');
 let store,broadcast,batches;
 try{
  if(!await bulkMasterCurrent(env,query))return result(mode,'disabled_or_ineligible');
  const verified=await verifyMaster({accountId:master,accessToken:masterAccessToken,hint:receipt.hint},{env,fetcher,socketFactory,clock});
  broadcast=await masterBroadcastGate({env,query,mode,receipt});
  if(!fresh()||!await broadcast())return result(mode,'broadcast_inactive',{masterVerified:true});
  store=(createStore??(mode==='demo'?createDemoCopyStore:createRealCopyStore))({env,query,clock});
  batches=planBulkBatches(await store.candidates(receipt,verified));
 }catch{return result(mode,'master_unverified');}
 const counts={confirmed:0,settled:0,skipped:0,reservedUnresolved:0,bulkRequests:0};
 const pendingVerification=[];
 const verify=(accountId,accessToken,reference)=>verifyFollower({accountId,accountType:mode,accessToken,reference},
  {env,fetcher:accountFetch(fetcher,accountId,follower.appId),socketFactory,clock});
 for(const batch of batches){
  if(!fresh()||!await broadcast()||!await bulkMasterCurrent(env,query)){counts.skipped+=batch.length;continue;}
  const ready=[];
  await dispatchCopyCandidates(batch,{env,appId:follower.appId,fresh,onSkip:()=>counts.skipped++,run:async candidate=>{
   let reservation;
   try{
    await store.reconcile(candidate,(token,reference)=>verify(candidate.accountId,token,reference),fresh);
    if(!fresh()){counts.skipped++;return;}
    reservation=await store.reserve(candidate);
    if(!reservation){counts.skipped++;return;}
    const token=await store.credential(reservation);
    if(!token||typeof token!=='string'||!TOKEN.test(token)||!fresh()||reservation.accountType!==mode||
     reservation.accountId!==candidate.accountId||reservation.currency!==candidate.currency||reservation.stakeMinor!==candidate.stakeMinor){
     counts.reservedUnresolved++;return;
    }
    ready.push({reservation,token});
   }catch{if(reservation)counts.reservedUnresolved++;else counts.skipped++;}
  }});
  // Recheck every reserved follower's current consent and risk revision
  // immediately before the request, then recheck site/master broadcast.
  const authorized=[];
  await dispatchCopyCandidates(ready,{env,appId:follower.appId,fresh,onSkip:()=>counts.reservedUnresolved++,run:async item=>{
   try{if(await store.stillAuthorized(item.reservation)&&fresh())authorized.push(item);else counts.reservedUnresolved++;}
   catch{counts.reservedUnresolved++;}
  }});
  if(!authorized.length)continue;
  let correlated=new Map(),sentAt,receivedAt;
  try{
   const p=parameters(authorized[0].reservation);
   if(planBulkBatches(authorized.map(x=>x.reservation)).length!==1||
    authorized.some(x=>JSON.stringify(parameters(x.reservation))!==JSON.stringify(p)))throw Error('BULK_TERMS_MISMATCH');
   if(!fresh()||!await broadcast()||!await bulkMasterCurrent(env,query)||!fresh())throw Error('BULK_STALE');
   // Deriv validates each PAT's ownership, trade permission and mode, and
   // applies the broker's balance checks. The ledger has already reserved
   // the configured follower risk allowance. No PAT reaches logs/UI.
   sentAt=clock();counts.bulkRequests++;
   const response=await fetcher('https://api.derivws.com/trading/v1/options/contracts/bulk-purchase/'+mode,{
    method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json','Deriv-App-ID':follower.appId},
    body:JSON.stringify({contract_parameters:p,accounts:authorized.map(({reservation,token})=>({account_id:reservation.accountId,token}))}),
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)
   });
   if(response.ok){
    const body=await response.json();receivedAt=clock();
    if(receivedAt>=sentAt&&receivedAt-sentAt<=timeoutMs)correlated=correlateBulkTransactions(body,authorized);
   }
  }catch{/* No retry: response may be lost after broker acceptance. */}
  // Dispatch subsequent fresh batches before opening receipt lookup sockets.
  // This keeps the independent confirmation work off the next batch's path.
  for(const item of authorized){
   const ref=correlated.get(item.reservation.accountId);
   if(!ref)counts.reservedUnresolved++;
   else pendingVerification.push({...item,ref,sentAt,receivedAt});
  }
 }
 // Even if the master pauses after submission, reconcile known purchases.
 await dispatchCopyCandidates(pendingVerification,{env,appId:follower.appId,fresh:()=>true,onSkip:()=>counts.reservedUnresolved++,run:async ({reservation:r,token,ref,sentAt,receivedAt})=>{
   try{
    const verified=await verify(r.accountId,token,{accountId:r.accountId,accountType:mode,currency:r.currency,...ref,
     stakeMinor:r.stakeMinor,market:r.market,contractType:r.contractType,barrier:r.barrier,
     earliestPurchase:Math.floor(sentAt/1000)-2,latestPurchase:Math.floor(receivedAt/1000)+2});
    const saved=await store.recordVerifiedReceipt(r,verified);
    if(saved.state==='settled')counts.settled++;else counts.confirmed++;
   }catch{counts.reservedUnresolved++;}
  }});
 return result(mode,'complete',{masterVerified:true,...counts});
}
