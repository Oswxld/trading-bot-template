// Internal paper controls only; never expose without verified user ownership.
import {validAccountId} from './master-identity.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const states=Object.freeze({start:'active',pause:'paused',resume:'active',stop:'stopped'});
const fail=code=>Object.assign(new Error(code),{code});
export const PAPER_CONTROL_INSERT=`insert into copy_trading_private.paper_session_controls(session_id,revision,action)
 select s.session_id,$2::integer,$3 from copy_trading_private.paper_sessions s
 where s.tenant_role=session_user and s.session_id=$1::uuid and s.record_id=$4::uuid and s.account_id=$5
 and s.account_type='demo' and s.simulated and not s.execution_authorized
 returning session_id,revision,action,state,changed_at,simulated,execution_authorized`;
export async function changePaperSessionControl(a,{query}={}){
 if(a?.simulated!==true||typeof a.sessionId!=='string'||!UUID.test(a.sessionId)||typeof a.recordId!=='string'||!UUID.test(a.recordId)||
 !validAccountId(a.accountId)||typeof a.action!=='string'||!Object.hasOwn(states,a.action)||
 !Number.isSafeInteger(a.expectedRevision)||a.expectedRevision<0||a.expectedRevision>=2147483647||typeof query!=='function')throw fail('PAPER_CONTROL_INVALID');
 const next=a.expectedRevision+1;
 let result;
 try{result=await query(PAPER_CONTROL_INSERT,[a.sessionId,next,a.action,a.recordId,a.accountId]);}
 catch{throw fail('PAPER_CONTROL_OUTCOME_UNKNOWN');}
 const r=result?.rows?.[0];
 if(!Array.isArray(result?.rows)||result.rows.length!==1||!r||r.session_id!==a.sessionId||r.revision!==next||
 r.action!==a.action||r.state!==states[a.action]||r.simulated!==true||r.execution_authorized!==false||
 !Number.isFinite(Date.parse(r.changed_at)))throw fail('PAPER_CONTROL_OUTCOME_UNKNOWN');
 return Object.freeze({sessionId:a.sessionId,revision:next,state:r.state,action:a.action,changedAt:new Date(r.changed_at).toISOString(),simulated:true,executionAuthorized:false});
}
