// Internal simulated-only storage, never a broker order adapter.
import {validAccountId} from './master-identity.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const isString=(v,pattern)=>typeof v==='string'&&pattern.test(v);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const currency=v=>isString(v,/^[A-Z0-9]{2,12}$/);
const inert=r=>r?.simulated===true&&r.execution_authorized===false;
export const PAPER_SESSION_INSERT=`insert into copy_trading_private.paper_sessions(session_id,record_id,settings_revision,initial_balance_minor)
 select $1::uuid,c.record_id,$3::integer,$4::integer from copy_trading_private.follower_credentials c
 where c.tenant_role=session_user and c.record_id=$2::uuid and c.account_id=$5 and c.currency=$6
 and c.account_type='demo' and c.state='pending' and not c.execution_enabled
 returning session_id,record_id,settings_revision,initial_balance_minor,account_id,currency,account_type,simulated,execution_authorized`;
export const PAPER_RESERVATION_INSERT=`insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 select s.session_id,i.intent_id,$3::integer,$4::bigint from copy_trading_private.paper_sessions s
 join copy_trading_private.paper_copy_intents i on i.tenant_role=s.tenant_role and i.record_id=s.record_id
 where s.tenant_role=session_user and s.session_id=$1::uuid and i.intent_id=$2 and i.stake_minor=$5::integer and i.currency=$6
 returning session_id,intent_id,hypothetical_payout_minor,opening_sequence::text,stake_minor,state,simulated,execution_authorized`;
export const PAPER_SETTLEMENT_INSERT=`insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values($1,$2,$3::text::bigint[],$4::text::integer[])
 returning intent_id,market,tick_sequences::text,tick_digits::text,session_id,win,profit_minor,simulated,execution_authorized`;
async function write(query,sql,values){
 if(typeof query!=='function')throw fail('PAPER_STORE_UNAVAILABLE');
 let result;
 try{result=await query(sql,values);}catch{throw fail('PAPER_EXECUTION_OUTCOME_UNKNOWN');}
 if(!Array.isArray(result?.rows)||result.rows.length!==1||!inert(result.rows[0]))throw fail('PAPER_EXECUTION_OUTCOME_UNKNOWN');
 return result.rows[0];
}
const receipt=(state,data)=>Object.freeze({state,...data,simulated:true,executionAuthorized:false});
export async function persistPaperSession(a,{query}={}){
 if(a?.paperActivated!==true||a.accountType!=='demo'||!validAccountId(a.accountId)||!currency(a.currency)||
 !isString(a.sessionId,UUID)||!isString(a.recordId,UUID)||!integer(a.revision,1,2147483647)||!integer(a.balanceMinor,1,100000000))throw fail('PAPER_SESSION_INVALID');
 const r=await write(query,PAPER_SESSION_INSERT,[a.sessionId,a.recordId,a.revision,a.balanceMinor,a.accountId,a.currency]);
 if(r.session_id!==a.sessionId||r.record_id!==a.recordId||r.settings_revision!==a.revision||r.initial_balance_minor!==a.balanceMinor||
 r.account_id!==a.accountId||r.currency!==a.currency||r.account_type!=='demo')throw fail('PAPER_EXECUTION_OUTCOME_UNKNOWN');
 return receipt('paper_session_created',{sessionId:a.sessionId,recordId:a.recordId,revision:a.revision,accountId:a.accountId,currency:a.currency,balanceMinor:a.balanceMinor});
}
export async function reservePaperIntent(a,{query}={}){
 if(a?.simulated!==true||!isString(a.sessionId,UUID)||!isString(a.intentId,HASH)||!currency(a.currency)||
 !integer(a.stakeMinor,1,100000000)||!integer(a.payoutMinor,a.stakeMinor+1,100000000)||!integer(a.openingSequence,0,Number.MAX_SAFE_INTEGER-10))throw fail('PAPER_RESERVATION_INVALID');
 const r=await write(query,PAPER_RESERVATION_INSERT,[a.sessionId,a.intentId,a.payoutMinor,a.openingSequence,a.stakeMinor,a.currency]);
 if(r.session_id!==a.sessionId||r.intent_id!==a.intentId||r.hypothetical_payout_minor!==a.payoutMinor||r.opening_sequence!==String(a.openingSequence)||
 r.stake_minor!==a.stakeMinor||r.state!=='reserved')throw fail('PAPER_EXECUTION_OUTCOME_UNKNOWN');
 return receipt('paper_reserved',{sessionId:a.sessionId,intentId:a.intentId,stakeMinor:a.stakeMinor});
}
export async function settlePaperIntent(a,{query}={}){
 if(a?.simulated!==true||!isString(a.intentId,HASH)||!isString(a.market,/^[A-Za-z0-9_]{1,40}$/)||
 !Array.isArray(a.sequences)||!Array.isArray(a.digits)||!integer(a.sequences.length,1,10)||a.sequences.length!==a.digits.length)throw fail('PAPER_TRACE_INVALID');
 // Copy arrays and reject sparse arrays, gaps and nonnumeric values.
 const seq=Array.from(a.sequences),digits=Array.from(a.digits);
 if(!seq.every((n,i)=>integer(n,1,Number.MAX_SAFE_INTEGER)&&(i===0||n===seq[i-1]+1))||!digits.every(n=>integer(n,0,9)))throw fail('PAPER_TRACE_INVALID');
 const sequences='{'+seq.join(',')+'}',trace='{'+digits.join(',')+'}';
 const r=await write(query,PAPER_SETTLEMENT_INSERT,[a.intentId,a.market,sequences,trace]);
 if(r.intent_id!==a.intentId||r.market!==a.market||r.tick_sequences!==sequences||r.tick_digits!==trace||!isString(r.session_id,UUID)||
 typeof r.win!=='boolean'||!integer(r.profit_minor,-100000000,100000000)||(r.win?r.profit_minor<=0:r.profit_minor>=0))throw fail('PAPER_EXECUTION_OUTCOME_UNKNOWN');
 return receipt('paper_settled',{sessionId:r.session_id,intentId:a.intentId,win:r.win,profitMinor:r.profit_minor});
}
