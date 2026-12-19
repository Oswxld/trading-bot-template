// Metadata-only integration planning, based on Deriv's documented
// 100-account / identical-contract constraint. Never a purchase payload.
// No tokens, network access, live risk authorization, or broker requests.
import {validAccountId} from './master-identity.mjs';
export const DERIV_BULK_ACCOUNT_LIMIT=100;
const HASH=/^[a-f0-9]{64}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const BARRIERS=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const validId=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const validStake=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,6})\.\d{2}$/.test(v)&&Number(v.replace('.',''))>=1&&Number(v.replace('.',''))<=100000000;
const invalid=()=>{throw Object.assign(new Error('DERIV_PAPER_BATCH_INVALID'),{code:'DERIV_PAPER_BATCH_INVALID'});};
function normalizedTerms(t){
 if(!t||typeof t!=='object'||Array.isArray(t)||!TYPES.has(t.contractType)||typeof t.market!=='string'||! /^[A-Za-z0-9_]{1,40}$/.test(t.market)||t.basis!=='stake'||t.durationUnit!=='t'||!Number.isSafeInteger(t.duration)||t.duration<1||t.duration>10)invalid();
 const barrier=BARRIERS.has(t.contractType);
 const expected=['contractType','market','basis','duration','durationUnit',...(barrier?['barrier']:[])];
 if(Object.keys(t).length!==expected.length||!expected.every(k=>Object.hasOwn(t,k)))invalid();
 if(barrier&&(typeof t.barrier!=='string'||! /^[0-9]$/.test(t.barrier)||(t.contractType==='DIGITOVER'&&t.barrier==='9')||(t.contractType==='DIGITUNDER'&&t.barrier==='0')))invalid();
 return Object.freeze({contractType:t.contractType,market:t.market,basis:'stake',duration:t.duration,durationUnit:'t',...(barrier?{barrier:t.barrier}:{})});
}
export function planDerivPaperBatches(intents){
 if(!Array.isArray(intents))invalid();
 const accounts=new Set(),ids=new Set(),groups=new Map();
 let eventKey=null;
 for(const intent of intents){
  if(intent?.state!=='paper_recorded'||intent.paperOnly!==true||intent.executionAuthorized!==false||intent.accountType!=='demo'||
   intent.riskReserved!==false||intent.websiteOriginVerified!==false||intent.fullParametersVerified!==false||
   !validAccountId(intent.accountId)||typeof intent.intentId!=='string'||!HASH.test(intent.intentId)||
   typeof intent.recordId!=='string'||!UUID.test(intent.recordId)||!Number.isSafeInteger(intent.settingsRevision)||intent.settingsRevision<1||intent.settingsRevision>2147483647||
   !validId(intent.masterContractId)||!validId(intent.masterTransactionId)||typeof intent.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(intent.currency)||!validStake(intent.stake))invalid();
  const terms=normalizedTerms(intent.terms);
  const key=JSON.stringify([intent.masterContractId,intent.masterTransactionId,intent.currency,terms]);
  if(eventKey!==null&&key!==eventKey)invalid();
  eventKey=key;
  const account=intent.accountId.toUpperCase();
  if(accounts.has(account)||ids.has(intent.intentId))invalid();
  accounts.add(account);ids.add(intent.intentId);
  const groupKey=JSON.stringify([key,intent.stake]);
  if(!groups.has(groupKey))groups.set(groupKey,{masterContractId:intent.masterContractId,masterTransactionId:intent.masterTransactionId,currency:intent.currency,stake:intent.stake,terms,members:[]});
  groups.get(groupKey).members.push(Object.freeze({accountId:intent.accountId,intentId:intent.intentId,recordId:intent.recordId,settingsRevision:intent.settingsRevision}));
 }
 const batches=[];
 for(const {members,...contract} of groups.values()){
  for(let i=0;i<members.length;i+=DERIV_BULK_ACCOUNT_LIMIT){
   batches.push(Object.freeze({...contract,accountType:'demo',members:Object.freeze(members.slice(i,i+DERIV_BULK_ACCOUNT_LIMIT)),paperOnly:true,executionAuthorized:false,riskReserved:false}));
  }
 }
 return Object.freeze({state:'paper_batches_planned',paperOnly:true,executionAuthorized:false,accountCount:accounts.size,batches:Object.freeze(batches)});
}
