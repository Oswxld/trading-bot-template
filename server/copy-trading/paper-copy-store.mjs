// Internal paper-only persistence. Not a broker adapter or public endpoint.
import {planPaperCopy} from './paper-copy-planner.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const columns='intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at';
export const PAPER_INTENT_INSERT=`insert into copy_trading_private.paper_copy_intents
 (${columns})
 values ($1,$2::uuid,$3::integer,$4,$5::bigint,$6::bigint,$7,$8,$9::integer,$10::integer,$11,$12,$13::integer,$14,$15::timestamptz)
 on conflict do nothing
 returning intent_id,record_id,settings_revision,master_account_id,master_contract_id::text,master_transaction_id::text,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at,
 state,paper_only,execution_authorized,website_origin_verified,full_parameters_verified,risk_reserved`;
const minor=value=>{
 const [whole,fraction='']=String(value).split('.');
 return Number(whole)*100+Number(fraction.padEnd(2,'0'));
};
export async function recordPaperCopy({master,follower,terms}={}, {env=process.env,query,clock=Date.now}={}){
 if(typeof query!=='function'||typeof clock!=='function')throw fail('PAPER_STORE_UNAVAILABLE');
 const siteId=env.COPY_TRADING_DATABASE_ROLE?.trim();
 const plan=planPaperCopy({master,follower,terms,siteId,env,now:clock()});
 if(plan.state!=='paper_planned')return plan;
 const values=[plan.intentId,plan.recordId,plan.settingsRevision,master.accountId,plan.masterContractId,plan.masterTransactionId,plan.accountId,plan.currency,
 minor(master.buyPrice),minor(plan.stake),plan.terms.market,plan.terms.contractType,plan.terms.duration,plan.terms.barrier??null,new Date(master.purchaseTime*1000).toISOString()];
 let result;
 try{result=await query(PAPER_INTENT_INSERT,values);}catch{throw fail('PAPER_RECORD_OUTCOME_UNKNOWN');}
 const rows=result?.rows;
 if(Array.isArray(rows)&&rows.length===0)return Object.freeze({state:'duplicate',paperOnly:true,executionAuthorized:false,intentId:plan.intentId});
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||!row||columns.split(',').slice(0,-1).some((key,i)=>row[key]!==values[i])||
 Date.parse(row.purchase_at)!==Date.parse(values[14])||row.state!=='paper_planned'||row.paper_only!==true||
 row.execution_authorized!==false||row.website_origin_verified!==false||row.full_parameters_verified!==false||row.risk_reserved!==false)throw fail('PAPER_RECORD_OUTCOME_UNKNOWN');
 return Object.freeze({...plan,state:'paper_recorded'});
}
