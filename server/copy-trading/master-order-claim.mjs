import {masterConfig} from './master-identity.mjs';
export const MASTER_ORDER_CLAIM=`insert into copy_trading_private.master_order_claims(operation_id,account_id,fingerprint,stake_minor,currency)
 values($1::uuid,$2,$3,$4::integer,$5) on conflict(tenant_role,operation_id) do nothing
 returning operation_id,account_id,fingerprint,stake_minor,currency,account_type`;
export function createMasterOrderClaim({env=process.env,query}={}){
 const config=masterConfig(env);
 if(!config||typeof query!=='function')throw Error('MASTER_CLAIM_UNAVAILABLE');
 return async a=>{
  if(a?.accountId!==config.demo||a.accountType!=='demo'||typeof a.operationId!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(a.operationId)||typeof a.fingerprint!=='string'||! /^[a-f0-9]{64}$/.test(a.fingerprint)||!Number.isSafeInteger(a.stakeMinor)||a.stakeMinor<1||a.stakeMinor>100000000||typeof a.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(a.currency))throw Error('MASTER_CLAIM_INVALID');
  const {operationId,accountId,fingerprint,stakeMinor,currency}=a;
  let rows;
  try{({rows}=await query(MASTER_ORDER_CLAIM,[operationId,accountId,fingerprint,stakeMinor,currency]));}catch{throw Error('MASTER_CLAIM_OUTCOME_UNKNOWN');}
  if(Array.isArray(rows)&&rows.length===0)return Object.freeze({state:'not_claimed'});
  const r=rows?.[0];
  if(!Array.isArray(rows)||rows.length!==1||r?.operation_id!==operationId||r.account_id!==accountId||r.fingerprint!==fingerprint||r.stake_minor!==stakeMinor||r.currency!==currency||r.account_type!=='demo')throw Error('MASTER_CLAIM_OUTCOME_UNKNOWN');
  return Object.freeze({state:'claimed',operationId,accountId,fingerprint});
 };
}

export const REAL_MASTER_ORDER_CLAIM=`insert into copy_trading_private.real_master_order_claims(operation_id,account_id,fingerprint,stake_minor,currency)
 values($1::uuid,$2,$3,$4::integer,$5) on conflict(tenant_role,operation_id) do nothing
 returning operation_id,account_id,fingerprint,stake_minor,currency,account_type`;
export function createRealMasterOrderClaim({env=process.env,query}={}){
 const config=masterConfig(env);
 if(!config||typeof query!=='function')throw Error('REAL_MASTER_CLAIM_UNAVAILABLE');
 return async a=>{
  if(a?.accountId!==config.real||a.accountType!=='real'||typeof a.operationId!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(a.operationId)||
  typeof a.fingerprint!=='string'||! /^[a-f0-9]{64}$/.test(a.fingerprint)||!Number.isSafeInteger(a.stakeMinor)||a.stakeMinor<1||a.stakeMinor>100000000||a.currency!=='USD')throw Error('REAL_MASTER_CLAIM_INVALID');
  const {operationId,accountId,fingerprint,stakeMinor,currency}=a;
  let rows;try{({rows}=await query(REAL_MASTER_ORDER_CLAIM,[operationId,accountId,fingerprint,stakeMinor,currency]));}
  catch{throw Error('REAL_MASTER_CLAIM_OUTCOME_UNKNOWN');}
  if(Array.isArray(rows)&&rows.length===0)return Object.freeze({state:'not_claimed'});
  const r=rows?.[0];
  if(!Array.isArray(rows)||rows.length!==1||r?.operation_id!==operationId||r.account_id!==accountId||r.fingerprint!==fingerprint||
     r.stake_minor!==stakeMinor||r.currency!==currency||r.account_type!=='real')throw Error('REAL_MASTER_CLAIM_OUTCOME_UNKNOWN');
  return Object.freeze({state:'claimed',operationId,accountId,fingerprint});
 };
}
