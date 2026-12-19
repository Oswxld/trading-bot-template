// Internal read-only candidate selection. No credentials, purchases or public API.
// The broker verification object must come from trusted server code; flags
// alone cannot authenticate a browser-supplied object.
import {masterConfig,validAccountId} from './master-identity.mjs';
import {validateCopySettings,COPY_SETTINGS_VERSION} from '../../src/services/copy-trading-settings.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ID=/^[1-9]\d{0,15}$/;
const safeId=v=>typeof v==='string'&&ID.test(v)&&Number.isSafeInteger(Number(v));
export const PAPER_ROUTING_BATCH_LIMIT=100;
export const PAPER_FOLLOWER_CANDIDATES=`select c.record_id,c.account_id,c.account_type,c.master_account_id,c.currency,c.state,c.execution_enabled,
 s.settings_version,s.revision,s.sizing_mode,s.fixed_stake_minor,s.multiplier_minor,s.max_stake_minor,s.max_concurrent,s.stop_loss_minor,s.take_profit_minor
 from copy_trading_private.follower_credentials c
 join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 where c.tenant_role=session_user and c.master_account_id=$1 and c.account_type='demo' and c.currency=$2
 and c.state='pending' and not c.execution_enabled
 and lower(c.account_id) not in (lower($1),lower($3))
 order by c.record_id limit 101`;
function decimal(n){
 if(n===null)return null;
 if(!Number.isSafeInteger(n)||n<1||n>100000000)throw fail('PAPER_ROUTING_UNAVAILABLE');
 return `${Math.floor(n/100)}.${String(n%100).padStart(2,'0')}`;
}
export async function listPaperFollowerCandidates(master,{env=process.env,query,clock=Date.now}={}){
 const config=masterConfig(env);
 if(!config||typeof query!=='function'||typeof clock!=='function')throw fail('PAPER_ROUTING_UNAVAILABLE');
 const now=clock();
 if(master?.accountType!=='demo'||master.accountId!==config.demo||master.brokerContractVerified!==true||master.executionAuthorized!==false||
 !safeId(master.contractId)||!safeId(master.transactionId)||typeof master.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(master.currency)||
 !Number.isSafeInteger(now)||!Number.isSafeInteger(master.purchaseTime)||master.purchaseTime<=0||
 now-master.purchaseTime*1000< -2000||now-master.purchaseTime*1000>30000)throw fail('PAPER_MASTER_UNVERIFIED');
 let result;
 try{result=await query(PAPER_FOLLOWER_CANDIDATES,[config.demo,master.currency,config.real]);}catch{throw fail('PAPER_ROUTING_UNAVAILABLE');}
 const rows=result?.rows;
 if(!Array.isArray(rows))throw fail('PAPER_ROUTING_UNAVAILABLE');
 if(rows.length>PAPER_ROUTING_BATCH_LIMIT)throw fail('PAPER_ROUTING_BATCH_EXCEEDED');
 const accounts=new Set(),records=new Set();
 const candidates=rows.map(row=>{
  if(!row||!UUID.test(row.record_id??'')||!validAccountId(row.account_id)||row.account_type!=='demo'||row.master_account_id!==config.demo||
   row.currency!==master.currency||row.state!=='pending'||row.execution_enabled!==false||row.settings_version!==COPY_SETTINGS_VERSION||
   !Number.isSafeInteger(row.revision)||row.revision<1||row.revision>2147483647)throw fail('PAPER_ROUTING_UNAVAILABLE');
  const account=row.account_id.toUpperCase();
  if([config.real,config.demo].some(id=>id.toUpperCase()===account)||accounts.has(account)||records.has(row.record_id))throw fail('PAPER_ROUTING_UNAVAILABLE');
  accounts.add(account);records.add(row.record_id);
  const checked=validateCopySettings({mode:row.sizing_mode,fixedStake:decimal(row.fixed_stake_minor),multiplier:decimal(row.multiplier_minor),
   maxStake:decimal(row.max_stake_minor),maxConcurrent:row.max_concurrent,stopLoss:decimal(row.stop_loss_minor),takeProfit:decimal(row.take_profit_minor)});
  if(!checked.ok)throw fail('PAPER_ROUTING_UNAVAILABLE');
  return Object.freeze({recordId:row.record_id,accountId:row.account_id,accountType:'demo',masterAccountId:config.demo,currency:row.currency,
   state:'pending',revision:row.revision,settings:checked.settings,executionAuthorized:false});
 });
 return Object.freeze(candidates);
}
