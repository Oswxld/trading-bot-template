// Offline only. No URL, fetch, credential retrieval, or live request API.
// Pinned source: Deriv schema production_v20261209_0.
// The REST contract_parameters schema is opaque; the mapping below is
// a candidate based on the new direct-buy field names, not verified
// against the live bulk purchase backend.
import {planDerivPaperBatches,DERIV_BULK_ACCOUNT_LIMIT} from './deriv-batch-planner.mjs';
const invalid=()=>Object.assign(new Error('BULK_REQUEST_FIXTURE_INVALID'),{code:'BULK_REQUEST_FIXTURE_INVALID'});
export function prepareDerivBulkFixture(batch){
 if(batch?.paperOnly!==true||batch.executionAuthorized!==false||batch.riskReserved!==false||batch.accountType!=='demo'||
 !Array.isArray(batch.members)||batch.members.length<1||batch.members.length>DERIV_BULK_ACCOUNT_LIMIT)throw invalid();
 // Reject sparse arrays and explicit credential fields rather than
 // copying arbitrary metadata into even a test request.
 const allowed=['accountId','intentId','recordId','settingsRevision'];
 const members=Array.from(batch.members);
 if(members.some(m=>!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).length!==allowed.length||
 !allowed.every(k=>Object.hasOwn(m,k))||typeof m.accountId!=='string'||m.accountId.length>64))throw invalid();
 let plan;
 try{
  plan=planDerivPaperBatches(members.map(m=>({
   ...m,state:'paper_recorded',paperOnly:true,executionAuthorized:false,riskReserved:false,
   websiteOriginVerified:false,fullParametersVerified:false,accountType:'demo',
   masterContractId:batch.masterContractId,masterTransactionId:batch.masterTransactionId,
   currency:batch.currency,stake:batch.stake,terms:batch.terms
  })));
 }catch{throw invalid();}
 if(plan.batches.length!==1||plan.accountCount!==members.length)throw invalid();
 const checked=plan.batches[0],t=checked.terms;
 const contract_parameters=Object.freeze({
  contract_type:t.contractType,underlying_symbol:t.market,basis:'stake',
  amount:Number(checked.stake),currency:checked.currency,duration:t.duration,duration_unit:'t',
  ...(Object.hasOwn(t,'barrier')?{barrier:t.barrier}:{})
 });
 const accounts=Object.freeze(checked.members.map((m,i)=>Object.freeze({account_id:m.accountId,token:'NOT_A_REAL_PAT_FIXTURE_'+(i+1)})));
 return Object.freeze({state:'fixture_prepared',fixtureOnly:true,executionAuthorized:false,
  contractParametersVerified:false,
  request:Object.freeze({
   headers:Object.freeze({'Deriv-App-ID':'NOT_A_REAL_APP_ID_FIXTURE','Content-Type':'application/json'}),
   body:Object.freeze({contract_parameters,accounts})
  })
 });
}
