// Pure, isolated simulated lifecycle. Never use this state as a live order
// authorization or as evidence of real broker settlement.
import {validateCopySettings} from '../../src/services/copy-trading-settings.mjs';
import {validAccountId} from './master-identity.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const BARRIERS=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const integer=(n,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const minor=s=>typeof s==='string'&&/^(?:0|[1-9]\d{0,6})\.\d{2}$/.test(s)?Number(s.replace('.','')):null;
const reject=(state,reason)=>Object.freeze({state,event:Object.freeze({kind:'paper_skipped',reason,simulated:true,executionAuthorized:false})});
const freezeState=s=>Object.freeze({...s,contracts:Object.freeze(s.contracts)});
const success=(state,event)=>Object.freeze({state:freezeState(state),event:Object.freeze({...event,simulated:true,executionAuthorized:false})});
const exposure=s=>s.contracts.reduce((sum,c)=>sum+(['open','unknown'].includes(c.status)?c.stakeMinor:0),0);
function validTerms(t){
 if(!t||!TYPES.has(t.contractType)||typeof t.market!=='string'||! /^[A-Za-z0-9_]{1,40}$/.test(t.market)||t.basis!=='stake'||t.durationUnit!=='t'||!integer(t.duration,1,10))return false;
 return BARRIERS.has(t.contractType)?typeof t.barrier==='string'&&/^[0-9]$/.test(t.barrier)&&!(t.contractType==='DIGITOVER'&&t.barrier==='9')&&!(t.contractType==='DIGITUNDER'&&t.barrier==='0'):t.barrier==null;
}
export function createPaperExecutionSession({sessionId,accountId,accountType,currency,recordId,revision,settings,balanceMinor,paperActivated}={}){
 const validated=validateCopySettings(settings);
 if(paperActivated!==true||accountType!=='demo'||!validAccountId(accountId)||!UUID.test(sessionId??'')||!UUID.test(recordId??'')||
 !integer(revision,1,2147483647)||typeof currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(currency)||!integer(balanceMinor,1,100000000)||!validated.ok)throw Error('PAPER_SESSION_INVALID');
 return freezeState({sessionId,accountId,accountType,currency,recordId,revision,settings:validated.settings,
  simulated:true,executionAuthorized:false,active:true,balanceMinor,realizedMinor:0,contracts:[]});
}
export function openPaperContract(state,{intent,quote}={}){
 if(!state||state.simulated!==true||state.executionAuthorized!==false||state.active!==true)return reject(state,'PAPER_SESSION_INACTIVE');
 if(intent?.state!=='paper_recorded'||intent.paperOnly!==true||intent.executionAuthorized!==false||intent.riskReserved!==false||
 !HASH.test(intent.intentId??'')||intent.accountId!==state.accountId||intent.accountType!=='demo'||intent.currency!==state.currency||
 intent.recordId!==state.recordId||intent.settingsRevision!==state.revision||!validTerms(intent.terms))return reject(state,'PAPER_INTENT_INVALID');
 if(state.contracts.some(c=>c.intentId===intent.intentId))return reject(state,'DUPLICATE_INTENT');
 const stake=minor(intent.stake);
 if(!integer(stake,1,100000000)||stake>minor(state.settings.maxStake))return reject(state,'STAKE_LIMIT');
 if(state.settings.mode==='fixed'&&stake!==minor(state.settings.fixedStake))return reject(state,'STAKE_MISMATCH');
 // The quote is an explicit hypothetical input, not a guessed or live price.
 if(quote?.simulated!==true||quote.intentId!==intent.intentId||quote.currency!==state.currency||
 quote.stakeMinor!==stake||!integer(quote.payoutMinor,stake+1,100000000)||!integer(quote.openingSequence,0,Number.MAX_SAFE_INTEGER-10))return reject(state,'PAPER_QUOTE_INVALID');
 if(state.contracts.length>=10000)return reject(state,'PAPER_HISTORY_LIMIT');
 if(state.contracts.some(c=>c.status==='unknown'))return reject(state,'PAPER_RECONCILIATION_REQUIRED');
 const open=state.contracts.filter(c=>c.status==='open').length;
 if(open>=state.settings.maxConcurrent)return reject(state,'CONCURRENCY_LIMIT');
 const reserved=exposure(state);
 if(state.realizedMinor>=minor(state.settings.takeProfit))return reject(state,'TAKE_PROFIT');
 if(state.realizedMinor<=-minor(state.settings.stopLoss)||Math.max(0,-state.realizedMinor)+reserved+stake>minor(state.settings.stopLoss))return reject(state,'STOP_LOSS_EXPOSURE');
 if(reserved+stake>state.balanceMinor)return reject(state,'INSUFFICIENT_PAPER_BALANCE');
 const contract=Object.freeze({intentId:intent.intentId,status:'open',stakeMinor:stake,payoutMinor:quote.payoutMinor,
  terms:Object.freeze({...intent.terms}),lastSequence:quote.openingSequence,ticks:0});
 return success({...state,contracts:[...state.contracts,contract]},{kind:'paper_opened',intentId:intent.intentId,reservedMinor:reserved+stake});
}
function won(t,digit){
 switch(t.contractType){
  case 'DIGITEVEN':return digit%2===0;
  case 'DIGITODD':return digit%2===1;
  case 'DIGITMATCH':return digit===Number(t.barrier);
  case 'DIGITDIFF':return digit!==Number(t.barrier);
  case 'DIGITOVER':return digit>Number(t.barrier);
  case 'DIGITUNDER':return digit<Number(t.barrier);
  default:return false;
 }
}
export function applyPaperTick(state,{market,sequence,digit}={}){
 if(!state||state.simulated!==true||state.executionAuthorized!==false||typeof market!=='string'||!integer(sequence,1)||!integer(digit,0,9))return reject(state,'PAPER_TICK_INVALID');
 let realized=state.realizedMinor,balance=state.balanceMinor;
 const settlements=[],unknown=[];
 const contracts=state.contracts.map(c=>{
  if(c.status!=='open'||c.terms.market!==market||sequence<=c.lastSequence)return c;
  if(sequence!==c.lastSequence+1){unknown.push(c.intentId);return Object.freeze({...c,status:'unknown'});}
  const ticks=c.ticks+1;
  if(ticks<c.terms.duration)return Object.freeze({...c,lastSequence:sequence,ticks});
  const win=won(c.terms,digit),profitMinor=win?c.payoutMinor-c.stakeMinor:-c.stakeMinor;
  realized+=profitMinor;balance+=profitMinor;
  settlements.push(Object.freeze({intentId:c.intentId,win,profitMinor,simulated:true}));
  return Object.freeze({...c,status:'settled',lastSequence:sequence,ticks,win,profitMinor});
 });
 return success({...state,contracts,realizedMinor:realized,balanceMinor:balance},{kind:'paper_tick_processed',settlements:Object.freeze(settlements),unknown:Object.freeze(unknown)});
}
export function stopPaperExecution(state){
 if(!state||state.simulated!==true||state.executionAuthorized!==false)return reject(state,'PAPER_SESSION_INVALID');
 return success({...state,active:false},{kind:'paper_stopped'});
}
