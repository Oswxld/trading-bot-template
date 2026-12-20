import {FAMILIES,STRATEGIES,familyOf,validDigit} from './recovery-config';
import {recoveryDecision} from './recovery-state';
import {rank} from './over-under-model';
import {EXPLORER_FAMILIES} from './contract-intelligence';

const rankingModes=new Set(['smart','probability','roi','balanced']);
const families=new Set(FAMILIES.map(([key])=>key));
const strategyKeys=new Set(STRATEGIES.map(([key])=>key));
const blocked=reason=>({allowed:false,active:false,reason,attempt:null,mode:null,families:[],contract:null});
const unique=xs=>[...new Set(xs)];
// Rotation starts after the original choice when it is in the selected list.
// It advances only after an authoritative settlement, not on a quote/tick retry.
function rotate(selected,original,attempt){
 const options=unique(selected);
 if(!options.length)return null;
 const start=options.indexOf(original);
 return options[((start<0?0:start+1)+attempt-1)%options.length];
}
// Normal strategy is supplied by the owning session, never modified in place.
// Legacy transition strategies are kept intact outside recovery. A family-only
// recovery using a legacy/nonportable mode uses Smart Auto to rank that family.
export function resolveRecoveryPlan(state,original){
 if(!original||!families.has(original.family))return blocked('Invalid original contract family');
 if(original.mode==='observe')return blocked('Observation only cannot execute recovery');
 const d=recoveryDecision(state);
 if(!d.allowed)return blocked(d.reason);
 if(state.mode!=='recovering')return {allowed:true,active:false,reason:'',attempt:null,mode:original.mode,families:[original.family],contract:null};
 const c=state.config,attempt=d.attempt;
 let scope=[original.family],mode=rankingModes.has(original.mode)?original.mode:'smart';
 if(c.method!=='strategy'){
  if(c.selection==='specific'){
   if(!d.contract||!validDigit(d.contract.type,d.contract.digit))return blocked('Invalid exact recovery contract');
   scope=[familyOf(d.contract.type)];
  }else{
   const selected=unique(c.families.filter(x=>families.has(x)));
   if(!selected.length)return blocked('No recovery contract families selected');
   scope=c.selection==='rotate'?[rotate(selected,original.family,attempt)]:selected;
  }
 }
 if(c.method!=='contract'){
  if(c.selection==='specific'){
   if(!strategyKeys.has(c.specificStrategy))return blocked('Invalid recovery analysis strategy');
   mode=c.specificStrategy;
  }else if(c.selection==='rotate'){
   const selected=c.strategies.filter(x=>rankingModes.has(x));
   mode=rotate(selected,original.mode,attempt);
   if(!mode)return blocked('No executable recovery strategies selected');
  }else mode=c.selection;
 }else if(c.selection==='specific')mode='manual';
 else if(c.selection!=='rotate')mode=c.selection;
 if(mode==='manual'&&!d.contract)return blocked('Manual Barrier requires an exact recovery contract');
 if(!rankingModes.has(mode)&&mode!=='manual')return blocked('Invalid recovery ranking mode');
 return {allowed:true,active:true,reason:'',attempt,mode,families:scope,contract:d.contract};
}

// Return only catalogued contracts within the selected recovery scope.
// An exact contract is never substituted with a different barrier or family.
export function recoveryCatalog(plan){
 if(!plan.allowed||!plan.active)return [];
 const items=plan.families.flatMap(f=>EXPLORER_FAMILIES[f]||[]);
 return plan.contract?items.filter(c=>c.type===plan.contract.type&&c.barrier===plan.contract.digit):items;
}

// The adapter supplies a validated model for the current tick and quotes
// scoped to the verified account currency and next stake. No orders here.
// All configured ROI/probability filters remain in force; do not relax them
// merely because a recovery attempt is waiting.
export function rankRecoveryCandidates({plan,model,quotes={},symbol,tickId,currency,stake,min,roiFilter,minRoi,now=Date.now()}){
 const empty=reason=>({candidate:null,rows:[],reason});
 if(!plan.allowed||!plan.active)return empty(plan.reason||'Recovery is not active');
 if(!symbol||!tickId||!model||model.symbol!==symbol||model.tickId!==tickId||!Array.isArray(model.rows))return empty('Waiting for current recovery market estimates');
 if(typeof currency!=='string'||!currency||!Number.isFinite(stake)||stake<=0||!Number.isFinite(now))return empty('Invalid recovery quote scope');
 // Require the actual session's filters; missing controls must not turn off a gate.
 if(!Number.isFinite(min)||!Number.isFinite(minRoi)||!['off','positive','conservative','custom'].includes(roiFilter))return empty('Recovery eligibility filters unavailable');
 const catalog=recoveryCatalog(plan),byKey=new Map(catalog.map(c=>[c.key,c]));
 if(!catalog.length)return empty('No recovery contracts available');
 const rows=model.rows.filter(c=>{
  const item=byKey.get(c.key);
  return item&&c.type===item.type&&c.barrier===item.barrier&&Number.isFinite(c.p)&&c.p>=0&&c.p<=1&&Number.isFinite(c.lower)&&c.lower>=0&&c.lower<=c.p;
 });
 if(!rows.length)return empty('Waiting for selected recovery contract estimates');
 const scopedQuotes=Object.fromEntries(catalog.flatMap(c=>{
  const q=quotes[c.key];
  return q&&q.currency===currency&&q.symbol===symbol&&q.stake===stake&&q.key===c.key?[[c.key,q]]:[];
 }));
 const ranked=rank({...model,rows},scopedQuotes,{mode:plan.mode,manualKey:plan.contract?catalog[0].key:'',stake,min,roiFilter,minRoi,now});
 const candidate=ranked.find(row=>row.eligible)||null;
 return {candidate,rows:ranked,reason:candidate?'':'No eligible recovery contract under current payout and risk filters'};
}
