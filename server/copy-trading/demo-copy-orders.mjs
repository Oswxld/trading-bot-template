// Internal demo-account order/risk store. No browser input or network purchase.
// The caller must supply a receipt from the authenticated master transport,
// plus an independent broker lookup of that exact receipt.
import {randomUUID} from 'node:crypto';
import {masterConfig,validAccountId} from './master-identity.mjs';
import {openFollowerCredential} from './credential-vault.mjs';
import {DEMO_COPY_CONSENT_VERSION} from './demo-copy-consent.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const id=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const currency=v=>typeof v==='string'&&/^[A-Z0-9]{2,12}$/.test(v);
const types=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const barriers=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const currentJoin=`join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 join lateral (select a.* from copy_trading_private.demo_copy_controls a where a.tenant_role=c.tenant_role and a.record_id=c.record_id order by a.revision desc limit 1) r on true`;
const currentWhere=`c.tenant_role=session_user and c.account_type='demo' and c.state='pending' and not c.execution_enabled
 and r.state='active' and r.consent_version='demo-copy-consent-v1' and r.settings_revision=s.revision`;
export const DEMO_COPY_CANDIDATES=`select c.record_id,c.account_id,c.currency,s.revision as settings_revision,r.revision as consent_revision,
 s.sizing_mode,s.fixed_stake_minor,s.multiplier_minor,s.max_stake_minor
 from copy_trading_private.follower_credentials c ${currentJoin}
 where ${currentWhere} and c.master_account_id=$1 and c.currency=$2 and r.changed_at<=to_timestamp($3)
 order by c.record_id limit 128`;
export const DEMO_COPY_CANDIDATES_PAGE=DEMO_COPY_CANDIDATES.replace('order by c.record_id','and c.record_id>$4::uuid order by c.record_id');
export const DEMO_COPY_RESERVE=`insert into copy_trading_private.demo_copy_orders
 (order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values($1::uuid,$2::uuid,$3::integer,$4::integer,$5,$6,to_timestamp($7),$8::integer,$9::integer,$10,$11,$12::integer,$13)
 on conflict do nothing returning order_id,record_id,follower_account_id,master_account_id,currency,stake_minor,settings_revision,consent_revision`;
export const DEMO_COPY_CREDENTIAL=`select c.record_id,c.account_id,c.account_type,c.currency,c.consent_version,c.credential_revision,c.credential_envelope
 from copy_trading_private.follower_credentials c ${currentJoin}
 join copy_trading_private.demo_copy_orders o on o.tenant_role=c.tenant_role and o.record_id=c.record_id
 where ${currentWhere} and o.order_id=$1::uuid and o.settings_revision=s.revision and o.consent_revision=r.revision
 and o.follower_account_id=c.account_id and o.master_account_id=c.master_account_id and c.master_account_id=$2
 and c.account_id=$3 and o.reserved_at>=clock_timestamp()-interval '15 seconds'
 and not exists(select 1 from copy_trading_private.demo_copy_receipts b where b.tenant_role=o.tenant_role and b.order_id=o.order_id)`;
export const DEMO_COPY_CURRENT=`select o.order_id from copy_trading_private.follower_credentials c ${currentJoin}
 join copy_trading_private.demo_copy_orders o on o.tenant_role=c.tenant_role and o.record_id=c.record_id
 where ${currentWhere} and o.order_id=$1::uuid and o.settings_revision=s.revision and o.consent_revision=r.revision
 and o.follower_account_id=c.account_id and o.master_account_id=c.master_account_id and c.master_account_id=$2
 and c.account_id=$3 and o.reserved_at>=clock_timestamp()-interval '15 seconds'
 and not exists(select 1 from copy_trading_private.demo_copy_receipts b where b.tenant_role=o.tenant_role and b.order_id=o.order_id)`;
export const DEMO_COPY_RECEIPT=`insert into copy_trading_private.demo_copy_receipts(order_id,contract_id,transaction_id,purchase_at)
 values($1::uuid,$2,$3,to_timestamp($4)) on conflict do nothing returning order_id,contract_id,transaction_id`;
// Read only known, confirmed open contracts, and only for the current consent.
export const DEMO_COPY_OPEN=`select c.record_id,c.account_id,c.account_type,c.currency,c.consent_version,c.credential_revision,c.credential_envelope,
 o.order_id,o.stake_minor,o.market,o.contract_type,o.barrier,b.contract_id,b.transaction_id,extract(epoch from b.purchase_at)::integer as purchase_time
 from copy_trading_private.follower_credentials c ${currentJoin}
 join copy_trading_private.demo_copy_orders o on o.tenant_role=c.tenant_role and o.record_id=c.record_id
 join copy_trading_private.demo_copy_receipts b on b.tenant_role=o.tenant_role and b.order_id=o.order_id
 left join copy_trading_private.demo_copy_settlements z on z.tenant_role=o.tenant_role and z.order_id=o.order_id
 where ${currentWhere} and c.record_id=$1::uuid and c.master_account_id=$2 and c.account_id=$3
 and s.revision=$4 and r.revision=$5 and o.follower_account_id=c.account_id and o.master_account_id=c.master_account_id
 and z.order_id is null order by b.purchase_at limit 8`;
export const DEMO_COPY_SETTLEMENT=`insert into copy_trading_private.demo_copy_settlements(order_id,sell_transaction_id,sell_price_minor,profit_minor)
 values($1::uuid,$2,$3::integer,$4::integer) on conflict do nothing returning order_id,sell_transaction_id,profit_minor`;

export function demoCopyStakeMinor(candidate,masterStakeMinor){
 if(!int(masterStakeMinor,1,100000000)||!int(candidate?.max_stake_minor,1,100000000))return null;
 let value;
 if(candidate.sizing_mode==='fixed'&&int(candidate.fixed_stake_minor,1,100000000)&&candidate.multiplier_minor===null)value=candidate.fixed_stake_minor;
 else if(candidate.sizing_mode==='exact'&&candidate.fixed_stake_minor===null&&candidate.multiplier_minor===null)value=masterStakeMinor;
 else if(candidate.sizing_mode==='multiplier'&&candidate.fixed_stake_minor===null&&int(candidate.multiplier_minor,1,10000))value=Math.floor(masterStakeMinor*candidate.multiplier_minor/100);
 else return null;
 return int(value,1,candidate.max_stake_minor)?value:null;
}
function masterSnapshot(receipt,verified,config,clock){
 const h=receipt?.hint,p=h?.parameters,now=clock(),stake=Math.round(h?.buyPrice*100);
 if(receipt?.kind!=='server.transport.correlated_purchase'||receipt.accountType!=='demo'||receipt.transportCorrelated!==true||
 !h||h.accountId!==config.demo||h.metadataComplete!==true||!p||!types.has(p.contractType)||
 !currency(h.currency)||!id(h.contractId)||!id(h.transactionId)||!int(stake,1,100000000)||stake/100!==h.buyPrice||p.amount!==h.buyPrice||
 p.basis!=='stake'||p.durationUnit!=='t'||!int(p.duration,1,10)||typeof p.market!=='string'||!/^[A-Za-z0-9_]{1,40}$/.test(p.market)||
 (barriers.has(p.contractType)?typeof p.barrier!=='string'||! /^[0-9]$/.test(p.barrier)||(p.contractType==='DIGITOVER'&&p.barrier==='9')||(p.contractType==='DIGITUNDER'&&p.barrier==='0'):p.barrier!=null)||
 !int(receipt.sentAt,0,now)||!int(receipt.observedAt,receipt.sentAt,now)||receipt.observedAt-receipt.sentAt>10000||now-receipt.observedAt>20000||
 verified?.brokerContractVerified!==true||verified.accountId!==config.demo||verified.accountType!=='demo'||verified.contractId!==h.contractId||
 verified.transactionId!==h.transactionId||verified.currency!==h.currency||verified.buyPrice!==h.buyPrice||verified.market!==p.market||
 verified.contractType!==p.contractType||!int(verified.purchaseTime,1,Math.floor(now/1000)+2)||
 verified.purchaseTime*1000<receipt.sentAt-2000||verified.purchaseTime*1000>receipt.observedAt+2000)throw fail('DEMO_MASTER_UNVERIFIED');
 return Object.freeze({masterAccountId:config.demo,contractId:h.contractId,transactionId:h.transactionId,currency:h.currency,
  purchaseTime:verified.purchaseTime,masterStakeMinor:stake,market:p.market,contractType:p.contractType,duration:p.duration,barrier:p.barrier??null,observedAt:receipt.observedAt});
}
export function createDemoCopyStore({env=process.env,query,clock=Date.now,makeUuid=randomUUID}={}){
 const config=masterConfig(env);
 if(!config||typeof query!=='function')throw fail('DEMO_COPY_STORE_UNAVAILABLE');
 const context=new WeakMap(),reservations=new WeakMap(),credentialRead=new WeakSet();
 const fresh=m=>clock()>=m.observedAt&&clock()-m.observedAt<=20000;
 async function candidates(receipt,verified){
  const master=masterSnapshot(receipt,verified,config,clock);
  const result=[],seen=new Set();
  let cursor='';
  do{
   if(!fresh(master))throw fail('DEMO_COPY_CANDIDATES_UNAVAILABLE');
   const values=[config.demo,master.currency,master.purchaseTime];
   const {rows}=await query(cursor?DEMO_COPY_CANDIDATES_PAGE:DEMO_COPY_CANDIDATES,cursor?[...values,cursor]:values);
   if(!Array.isArray(rows)||rows.length>128||!fresh(master))throw fail('DEMO_COPY_CANDIDATES_UNAVAILABLE');
   for(const row of rows){
    if(!uuid(row.record_id)||row.record_id<=cursor||!validAccountId(row.account_id)||seen.has(row.account_id.toUpperCase())||
   Object.values(config).some(a=>a.toUpperCase()===row.account_id.toUpperCase())||row.currency!==master.currency||
   !int(row.settings_revision,1,2147483647)||!int(row.consent_revision,1,2147483647))throw fail('DEMO_COPY_CANDIDATES_UNAVAILABLE');
    cursor=row.record_id;seen.add(row.account_id.toUpperCase());
   const stakeMinor=demoCopyStakeMinor(row,master.masterStakeMinor);
   if(stakeMinor===null)continue;
   const candidate=Object.freeze({recordId:row.record_id,accountId:row.account_id,currency:row.currency,stakeMinor,
    settingsRevision:row.settings_revision,consentRevision:row.consent_revision});
   context.set(candidate,master);result.push(candidate);
  }
   if(rows.length<128)break;
  }while(true);
  return Object.freeze(result);
 }
 // A later master event can reconcile known open receipts before consuming
 // another risk reservation. Unknown buys are deliberately never replayed.
 async function reconcile(candidate,verify,current){
  const m=context.get(candidate);
  if(!m||!fresh(m)||!current())return;
  const {rows}=await query(DEMO_COPY_OPEN,[candidate.recordId,config.demo,candidate.accountId,candidate.settingsRevision,candidate.consentRevision]);
  if(!Array.isArray(rows)||rows.length>8)throw fail('DEMO_COPY_RECONCILE_INVALID');
  for(const r of rows){
   if(!fresh(m)||!current())break;
   if(r.record_id!==candidate.recordId||r.account_id!==candidate.accountId||r.account_type!=='demo'||r.currency!==candidate.currency||
    r.consent_version!=='copy-trading-consent-v1'||r.credential_revision!==1||!uuid(r.order_id)||!id(r.contract_id)||!id(r.transaction_id)||
    !int(r.purchase_time,1,Math.floor(clock()/1000)+2)||!int(r.stake_minor,1,100000000)||!types.has(r.contract_type))throw fail('DEMO_COPY_RECONCILE_INVALID');
   let token;
   try{
    token=openFollowerCredential(r.credential_envelope,{recordId:r.record_id,accountId:r.account_id,accountType:'demo',
     currency:r.currency,consentVersion:r.consent_version,revision:r.credential_revision},{env});
    const v=await verify(token,{accountId:r.account_id,accountType:'demo',currency:r.currency,contractId:r.contract_id,
     transactionId:r.transaction_id,stakeMinor:r.stake_minor,market:r.market,contractType:r.contract_type,barrier:r.barrier,
     earliestPurchase:r.purchase_time,latestPurchase:r.purchase_time});
    if(v?.brokerContractVerified!==true||v.settlementVerified!==true||v.accountType!=='demo'||v.accountId!==r.account_id||
     v.contractId!==r.contract_id||v.transactionId!==r.transaction_id||v.stakeMinor!==r.stake_minor||v.currency!==r.currency||
     v.purchaseTime!==r.purchase_time||v.market!==r.market||v.contractType!==r.contract_type||
     !id(v.sellTransactionId)||!int(v.sellPriceMinor,0,100000000)||v.profitMinor!==v.sellPriceMinor-r.stake_minor)continue;
    await query(DEMO_COPY_SETTLEMENT,[r.order_id,v.sellTransactionId,v.sellPriceMinor,v.profitMinor]);
   }finally{token=undefined;}
  }
 }
 async function reserve(candidate){
  const m=context.get(candidate);
  if(!m||!fresh(m))return null;
  context.delete(candidate); // one attempt, including uncertain writes
  const orderId=makeUuid();
  if(!uuid(orderId))throw fail('DEMO_COPY_STORE_UNAVAILABLE');
  const {rows}=await query(DEMO_COPY_RESERVE,[orderId,candidate.recordId,candidate.settingsRevision,candidate.consentRevision,
   m.contractId,m.transactionId,m.purchaseTime,m.masterStakeMinor,candidate.stakeMinor,m.market,m.contractType,m.duration,m.barrier]);
  if(Array.isArray(rows)&&rows.length===0)return null;
  const r=rows?.[0];
  if(!Array.isArray(rows)||rows.length!==1||r.order_id!==orderId||r.record_id!==candidate.recordId||
   r.follower_account_id!==candidate.accountId||r.master_account_id!==config.demo||r.currency!==m.currency||
   r.stake_minor!==candidate.stakeMinor||r.settings_revision!==candidate.settingsRevision||r.consent_revision!==candidate.consentRevision)
   throw fail('DEMO_COPY_RESERVATION_UNKNOWN');
  const reserved=Object.freeze({...candidate,orderId,accountType:'demo',market:m.market,contractType:m.contractType,duration:m.duration,barrier:m.barrier});
  reservations.set(reserved,m);
  return reserved;
 }
 // Only an ephemeral object returned by reserve, from this store instance, may
 // retrieve this exact account's envelope. No PAT is returned to HTTP callers.
 async function credential(reservation){
  const m=reservations.get(reservation);
  if(!m||!fresh(m)||credentialRead.has(reservation))return null;
  credentialRead.add(reservation);
  const {rows}=await query(DEMO_COPY_CREDENTIAL,[reservation.orderId,config.demo,reservation.accountId]);
  if(!Array.isArray(rows)||rows.length!==1)return null;
  const r=rows[0];
  if(r.account_id!==reservation.accountId||r.record_id!==reservation.recordId||r.account_type!=='demo'||
   r.currency!==reservation.currency||r.consent_version!=='copy-trading-consent-v1'||r.credential_revision!==1)
   throw fail('DEMO_COPY_CREDENTIAL_INVALID');
  return openFollowerCredential(r.credential_envelope,{recordId:r.record_id,accountId:r.account_id,accountType:'demo',
   currency:r.currency,consentVersion:r.consent_version,revision:r.credential_revision},{env});
 }
 async function stillAuthorized(reservation){
  const m=reservations.get(reservation);
  if(!m||!fresh(m))return false;
  const {rows}=await query(DEMO_COPY_CURRENT,[reservation.orderId,config.demo,reservation.accountId]);
  return Array.isArray(rows)&&rows.length===1&&rows[0].order_id===reservation.orderId&&fresh(m);
 }
 async function recordVerifiedReceipt(reservation,verified){
  if(!reservations.has(reservation)||verified?.brokerContractVerified!==true||verified.accountId!==reservation.accountId||
   verified.accountType!=='demo'||verified.currency!==reservation.currency||verified.stakeMinor!==reservation.stakeMinor||
   verified.market!==reservation.market||verified.contractType!==reservation.contractType||
   !id(verified.contractId)||!id(verified.transactionId)||!int(verified.purchaseTime,1,Math.floor(clock()/1000)+2))throw fail('DEMO_COPY_RECEIPT_INVALID');
  const {rows}=await query(DEMO_COPY_RECEIPT,[reservation.orderId,verified.contractId,verified.transactionId,verified.purchaseTime]);
  const r=rows?.[0];
  if(!Array.isArray(rows)||rows.length!==1||r.order_id!==reservation.orderId||r.contract_id!==verified.contractId||r.transaction_id!==verified.transactionId)throw fail('DEMO_COPY_RECEIPT_UNKNOWN');
  if(verified.settlementVerified===true){
   if(!id(verified.sellTransactionId)||!int(verified.sellPriceMinor,0,100000000)||verified.profitMinor!==verified.sellPriceMinor-reservation.stakeMinor)
    throw fail('DEMO_COPY_SETTLEMENT_INVALID');
   const s=await query(DEMO_COPY_SETTLEMENT,[reservation.orderId,verified.sellTransactionId,verified.sellPriceMinor,verified.profitMinor]);
   if(!Array.isArray(s.rows)||s.rows.length!==1||s.rows[0].order_id!==reservation.orderId||s.rows[0].sell_transaction_id!==verified.sellTransactionId||
    s.rows[0].profit_minor!==verified.profitMinor)throw fail('DEMO_COPY_SETTLEMENT_UNKNOWN');
  }
  return Object.freeze({state:verified.settlementVerified===true?'settled':'confirmed',orderId:reservation.orderId});
 }
 return Object.freeze({candidates,reconcile,reserve,credential,stillAuthorized,recordVerifiedReceipt});
}
