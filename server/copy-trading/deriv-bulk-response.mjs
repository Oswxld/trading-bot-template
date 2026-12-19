// Offline fixture inspector for Deriv production_v20261209_0 bulk response.
// Not a broker client, purchase confirmation, or execution authority.
// Never retry based on these classifications.
import {validAccountId} from './master-identity.mjs';
const HASH=/^[a-f0-9]{64}$/;
const integer=v=>Number.isSafeInteger(v)&&v>0;
const own=(o,k)=>Object.hasOwn(o,k);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const positiveMinor=v=>{
 if(typeof v!=='number'||!Number.isFinite(v)||v<=0)return null;
 const s=String(v);
 if(!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(s))return null;
 const [w,f='']=s.split('.');
 const n=Number(w)*100+Number(f.padEnd(2,'0'));
 return n<=100000000?n:null;
};
const error=()=>Object.assign(new Error('BULK_FIXTURE_BATCH_INVALID'),{code:'BULK_FIXTURE_BATCH_INVALID'});
function membersOf(batch){
 if(batch?.paperOnly!==true||batch.executionAuthorized!==false||batch.riskReserved!==false||batch.accountType!=='demo'||
 !Array.isArray(batch.members)||batch.members.length<1||batch.members.length>100||
 typeof batch.stake!=='string'||! /^(?:0|[1-9]\d{0,6})\.\d{2}$/.test(batch.stake)||positiveMinor(Number(batch.stake))===null)throw error();
 const accounts=new Set(),ids=new Set();
 return batch.members.map(m=>{
  if(!validAccountId(m?.accountId)||m.accountId.length>64||typeof m.intentId!=='string'||!HASH.test(m.intentId)||
   accounts.has(m.accountId.toUpperCase())||ids.has(m.intentId))throw error();
  accounts.add(m.accountId.toUpperCase());ids.add(m.intentId);
  return Object.freeze({accountId:m.accountId,intentId:m.intentId});
 });
}
const outcome=(member,state,reason,details={})=>Object.freeze({...member,state,reason,...details,fixtureOnly:true,executionAuthorized:false,retryAllowed:false});
export function inspectDerivBulkFixture(batch,{httpStatus,body}={}){
 const members=membersOf(batch),byAccount=new Map(members.map(m=>[m.accountId,m]));
 const finish=outcomes=>Object.freeze({state:'fixture_inspected',fixtureOnly:true,executionAuthorized:false,retryAllowed:false,
  reportedSuccess:outcomes.filter(x=>x.state==='reported_success').length,reportedFailure:outcomes.filter(x=>x.state==='reported_failure').length,
  unknown:outcomes.filter(x=>x.state==='unknown').length,outcomes:Object.freeze(outcomes)});
 const allUnknown=reason=>finish(members.map(m=>outcome(m,'unknown',reason)));
 if(httpStatus!==200)return allUnknown('HTTP_OUTCOME_UNCERTAIN');
 const meta=body?.meta,rows=body?.data?.transactions;
 if(!object(body)||!object(meta)||typeof meta.endpoint!=='string'||
 !['/contracts/bulk-purchase','/contracts/bulk-purchase/demo','/trading/v1/options/contracts/bulk-purchase/demo'].includes(meta.endpoint)||
 meta.method!=='POST'||!Number.isSafeInteger(meta.timing)||meta.timing<0||
 !Array.isArray(rows)||rows.length>100||own(body,'errors'))return allUnknown('RESPONSE_ENVELOPE_INVALID');
 const byRow=new Map(),duplicates=new Set(),contracts=new Set(),transactions=new Set();
 for(const row of rows){
  if(!object(row)||typeof row.account_id!=='string'||!byAccount.has(row.account_id))return allUnknown('UNEXPECTED_ACCOUNT_RESULT');
  if(byRow.has(row.account_id))duplicates.add(row.account_id);
  byRow.set(row.account_id,row);
  if(integer(row.contract_id)){
   if(contracts.has(row.contract_id))return allUnknown('DUPLICATE_CONTRACT_IDENTIFIER');
   contracts.add(row.contract_id);
  }
  if(integer(row.transaction_id)){
   if(transactions.has(row.transaction_id))return allUnknown('DUPLICATE_TRANSACTION_IDENTIFIER');
   transactions.add(row.transaction_id);
  }
 }
 const expected=positiveMinor(Number(batch.stake));
 return finish(members.map(m=>{
  if(duplicates.has(m.accountId))return outcome(m,'unknown','DUPLICATE_ACCOUNT_RESULT');
  const row=byRow.get(m.accountId);
  if(!row)return outcome(m,'unknown','MISSING_ACCOUNT_RESULT');
  const successFields=['contract_id','transaction_id','buy_price'];
  const anySuccess=successFields.some(k=>own(row,k));
  if(own(row,'error')){
   if(anySuccess||!object(row.error)||typeof row.error.code!=='string'||!row.error.code||typeof row.error.message!=='string')return outcome(m,'unknown','AMBIGUOUS_ACCOUNT_RESULT');
   // Do not echo provider messages/codes; they may contain sensitive values.
   return outcome(m,'reported_failure','BROKER_REPORTED_ERROR');
  }
  if(!integer(row.contract_id)||!integer(row.transaction_id)||positiveMinor(row.buy_price)!==expected)return outcome(m,'unknown','PURCHASE_DETAILS_UNVERIFIED');
  return outcome(m,'reported_success','FIXTURE_PURCHASE_REPORTED',{contractId:String(row.contract_id),transactionId:String(row.transaction_id),buyPrice:batch.stake});
 }));
}
