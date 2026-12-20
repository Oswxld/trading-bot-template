// Server-only, paper-only global controls. No broker purchases or public API.
import {masterConfig,verifyCopyRole} from './master-identity.mjs';
const states=Object.freeze({start:'active',pause:'paused',resume:'active',stop:'stopped'});
const fail=code=>Object.assign(new Error(code),{code});
export const PAPER_BROADCAST_INSERT=`insert into copy_trading_private.paper_master_broadcast(master_account_id,revision,action)
 values($1,$2::integer,$3)
 returning master_account_id,revision,action,state,changed_at,account_type,simulated,execution_authorized`;
export async function changePaperMasterBroadcast(a,{env=process.env,query,fetcher=fetch}={}){
 const config=masterConfig(env);
 if(!config||a?.simulated!==true||a.accountType!=='demo'||a.accountId!==config.demo||
 typeof a.action!=='string'||!Object.hasOwn(states,a.action)||
 !Number.isSafeInteger(a.expectedRevision)||a.expectedRevision<0||a.expectedRevision>=2147483647||
 typeof query!=='function')throw fail('PAPER_BROADCAST_INVALID');
 const {accountId,accessToken,action,expectedRevision}=a;
 const role=await verifyCopyRole({accountId,accessToken},{env,fetcher});
 if(role.role!=='master'||role.accountType!=='demo')throw fail('PAPER_MASTER_REQUIRED');
 const revision=expectedRevision+1;
 let result;
 try{result=await query(PAPER_BROADCAST_INSERT,[accountId,revision,action]);}
 catch{throw fail('PAPER_BROADCAST_OUTCOME_UNKNOWN');}
 const r=result?.rows?.[0];
 if(!Array.isArray(result?.rows)||result.rows.length!==1||!r||r.master_account_id!==accountId||r.revision!==revision||
 r.action!==action||r.state!==states[action]||r.account_type!=='demo'||r.simulated!==true||r.execution_authorized!==false||
 !Number.isFinite(Date.parse(r.changed_at)))throw fail('PAPER_BROADCAST_OUTCOME_UNKNOWN');
 return Object.freeze({accountId,accountType:'demo',revision,action,state:r.state,changedAt:new Date(r.changed_at).toISOString(),simulated:true,executionAuthorized:false});
}

export const PAPER_BROADCAST_READ=`select master_account_id,revision,action,state,changed_at,account_type,simulated,execution_authorized
 from copy_trading_private.paper_master_broadcast where tenant_role=session_user and master_account_id=$1
 order by revision desc limit 1`;
export async function readPaperMasterBroadcast(a,{env=process.env,query,fetcher=fetch}={}){
 const config=masterConfig(env);
 if(!config||a?.simulated!==true||a.accountType!=='demo'||a.accountId!==config.demo||typeof query!=='function')throw fail('PAPER_BROADCAST_INVALID');
 const {accountId,accessToken}=a;
 const role=await verifyCopyRole({accountId,accessToken},{env,fetcher});
 if(role.role!=='master'||role.accountType!=='demo')throw fail('PAPER_MASTER_REQUIRED');
 let result;
 try{result=await query(PAPER_BROADCAST_READ,[accountId]);}catch{throw fail('PAPER_BROADCAST_UNAVAILABLE');}
 const common={accountId,accountType:'demo',simulated:true,executionAuthorized:false};
 if(Array.isArray(result?.rows)&&result.rows.length===0)return Object.freeze({...common,revision:0,action:null,state:'inactive',changedAt:null});
 const r=result?.rows?.[0];
 if(!Array.isArray(result?.rows)||result.rows.length!==1||!r||r.master_account_id!==accountId||
 !Number.isSafeInteger(r.revision)||r.revision<1||r.revision>2147483647||!Object.hasOwn(states,r.action)||r.state!==states[r.action]||
 r.account_type!=='demo'||r.simulated!==true||r.execution_authorized!==false||!Number.isFinite(Date.parse(r.changed_at)))throw fail('PAPER_BROADCAST_UNAVAILABLE');
 return Object.freeze({...common,revision:r.revision,action:r.action,state:r.state,changedAt:new Date(r.changed_at).toISOString()});
}
