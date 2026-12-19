// Paper only. Account ownership is checked on every read or control.
import {randomUUID} from 'node:crypto';
import {masterConfig,validAccountId} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {persistPaperSession} from './paper-execution-store.mjs';
import {changePaperSessionControl} from './paper-session-control.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const states=Object.freeze({start:'active',pause:'paused',resume:'active',stop:'stopped'});
const fail=code=>Object.assign(new Error(code),{code});
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export const PAPER_FOLLOWER_SESSION_READ=`select c.record_id,c.account_id,c.currency,c.master_account_id,
 f.revision as settings_revision,s.session_id,s.settings_revision as session_settings_revision,
 s.initial_balance_minor,s.simulated,s.execution_authorized,
 p.revision as control_revision,p.action,p.state,p.changed_at
 from copy_trading_private.follower_credentials c
 join copy_trading_private.follower_settings f on f.tenant_role=c.tenant_role and f.record_id=c.record_id
 left join copy_trading_private.paper_sessions s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 left join lateral (select revision,action,state,changed_at from copy_trading_private.paper_session_controls
 where tenant_role=s.tenant_role and session_id=s.session_id order by revision desc limit 1) p on true
 where c.tenant_role=session_user and c.record_id=$1::uuid and c.account_id=$2 and c.currency=$3
 and c.account_type='demo' and c.state='pending' and not c.execution_enabled`;
export async function readPaperFollowerSession(a,{env=process.env,query,fetcher=fetch}={}){
 const config=masterConfig(env);
 if(!config||a?.accountType!=='demo'||!validAccountId(a.accountId)||[config.real,config.demo].some(id=>id.toUpperCase()===a.accountId.toUpperCase())||
 typeof a.recordId!=='string'||!UUID.test(a.recordId)||typeof query!=='function')throw fail('PAPER_FOLLOWER_INVALID');
 const {currency}=await verifyFollowerAccountOwnership(a,{fetcher,requireCurrency:true});
 let result;
 try{result=await query(PAPER_FOLLOWER_SESSION_READ,[a.recordId,a.accountId,currency]);}catch{throw fail('PAPER_FOLLOWER_UNAVAILABLE');}
 const r=result?.rows?.[0];
 if(!Array.isArray(result?.rows)||result.rows.length!==1||!r||r.record_id!==a.recordId||r.account_id!==a.accountId||r.currency!==currency||
 r.master_account_id!==config.demo||!int(r.settings_revision,1,2147483647))throw fail('PAPER_FOLLOWER_UNAVAILABLE');
 const common={accountId:a.accountId,recordId:a.recordId,accountType:'demo',currency,settingsRevision:r.settings_revision,simulated:true,executionAuthorized:false};
 if(r.session_id===null)return Object.freeze({...common,sessionId:null,sessionSettingsRevision:null,balanceMinor:null,revision:0,state:'not_created',action:null,changedAt:null});
 if(typeof r.session_id!=='string'||!UUID.test(r.session_id)||r.simulated!==true||r.execution_authorized!==false||
 !int(r.session_settings_revision,1,2147483647)||!int(r.initial_balance_minor,1,100000000))throw fail('PAPER_FOLLOWER_UNAVAILABLE');
 const inactive=r.control_revision===null;
 if(!inactive&&(!int(r.control_revision,1,2147483647)||!Object.hasOwn(states,r.action)||states[r.action]!==r.state||!Number.isFinite(Date.parse(r.changed_at))))throw fail('PAPER_FOLLOWER_UNAVAILABLE');
 return Object.freeze({...common,sessionId:r.session_id,sessionSettingsRevision:r.session_settings_revision,balanceMinor:r.initial_balance_minor,
 revision:inactive?0:r.control_revision,state:inactive?'inactive':r.state,action:inactive?null:r.action,changedAt:inactive?null:new Date(r.changed_at).toISOString()});
}
export async function commandPaperFollowerSession(a,deps={}){
 const status=await readPaperFollowerSession(a,deps);
 if(a.action==='create'){
  if(status.state!=='not_created'||a.expectedSettingsRevision!==status.settingsRevision||!int(a.balanceMinor,1,100000000))throw fail('PAPER_FOLLOWER_CONFLICT');
  const created=await persistPaperSession({sessionId:randomUUID(),recordId:status.recordId,revision:status.settingsRevision,accountId:status.accountId,
   accountType:'demo',currency:status.currency,balanceMinor:a.balanceMinor,paperActivated:true},{query:deps.query});
  return Object.freeze({...status,sessionId:created.sessionId,sessionSettingsRevision:status.settingsRevision,balanceMinor:created.balanceMinor,state:'inactive'});
 }
 if(!Object.hasOwn(states,a.action)||!status.sessionId||a.sessionId!==status.sessionId||a.expectedRevision!==status.revision||
 (['start','resume'].includes(a.action)&&status.settingsRevision!==status.sessionSettingsRevision))throw fail('PAPER_FOLLOWER_CONFLICT');
 const changed=await changePaperSessionControl({...a,simulated:true},{query:deps.query});
 return Object.freeze({...status,revision:changed.revision,state:changed.state,action:changed.action,changedAt:changed.changedAt});
}
