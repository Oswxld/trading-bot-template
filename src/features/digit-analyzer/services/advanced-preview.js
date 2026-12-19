import {contractLabel,FAMILIES,STRATEGIES} from './recovery-config';
import {SIZING_METHODS} from './stake-sizing';
import {resolveRecoveryPlan,rankRecoveryCandidates} from './recovery-strategy';
const amount=(n,c)=>Number.isFinite(n)?(n>=0?'+':'')+n.toFixed(2)+' '+c:'—';
const label=(list,key)=>list.find(([id])=>id===key)?.[1]||key;
// Read-only presentation. This helper never reserves an order, advances a
// sequence or changes the actual session. A displayed estimate is not a buy.
export function describeAdvancedPreview({recovery,sizing,original,currency,stake,decision,pending,running,model,quotes,symbol,tickId,min,roiFilter,minRoi,availableTypes,marketReady}){
 if(!recovery&&!sizing)return null;
 const outstanding=!!pending||!!recovery?.pending;
 const active=recovery?.mode==='recovering';
 const stopped=!running||recovery?.mode==='stopped';
 const configuredStake=outstanding?stake:sizing?decision?.allowed?decision.stake:null:stake;
 const sizingLabel=sizing?label(SIZING_METHODS,sizing.config.method):'Fixed Stake';
 let contract=null,probability=null,roi=null,detail='',strategy=original.mode;
 if(stopped){contract='Session stopped';detail=recovery?.reason||'No new orders authorized.';}
 else if(outstanding){contract='Awaiting verified settlement';detail='Next contract is not decided until the outstanding trade settles.';}
 else if(sizing&&(!decision?.allowed||configuredStake===null)){contract='Stake blocked';detail=decision?.reason||'Waiting for a verified stake decision.';}
 else if(active){
  const plan=resolveRecoveryPlan(recovery,original);
  strategy=label(STRATEGIES,plan.mode)||original.mode;
  if(!plan.allowed){contract='Recovery blocked';detail=plan.reason;}
  else{
   const exact=plan.contract?contractLabel(plan.contract):null;
   const scope=plan.families.map(f=>label(FAMILIES,f)).join(' / ');
   const ranked=marketReady&&availableTypes instanceof Set?rankRecoveryCandidates({plan,model:model?{...model,rows:model.rows.filter(c=>availableTypes.has(c.type))}:null,quotes,symbol,tickId,currency,stake:configuredStake,min,roiFilter,minRoi}):null;
   const candidate=ranked?.candidate;
   contract=candidate?candidate.side+(candidate.barrier===null?'':' '+candidate.barrier):exact||'Evaluating '+scope;
   probability=candidate?.p??null;roi=candidate?.roi??null;
   detail=candidate?'Indicative recovery candidate; fresh purchase checks still required.':exact?'Configured recovery contract · waiting for eligibility and fresh payout.':ranked?.reason||'Waiting for synchronized market data and recovery payouts.';
  }
 }
 const max=recovery?.config?.maxAttempts;
 const count=active?Math.min(max,recovery.pending?.attempt??recovery.attempts+1):null;
 const exit=recovery?.lastExit;
 const recoveryText=stopped?'Stopped':active?'Recovery active':recovery?'Recovery armed':'Recovery off';
 return {contract,probability,roi,detail,stake:configuredStake===null||!Number.isFinite(configuredStake)?'':String(configuredStake),
  status:recoveryText,strategy:active?strategy:null,attempt:count===null?null:count+' / '+max,
  cycleNet:active||recovery?.mode==='stopped'&&recovery.cycle>0?amount(recovery.cyclePnl,currency):null,
  trigger:recovery&&!active&&!stopped?recovery.lossStreak+' / '+recovery.config.afterLosses+' losses':null,
  lastExit:exit?exit.reason+' · '+amount(exit.net,currency):null,sizingLabel,stakeLabel:outstanding?'Reserved / current stake':'Next calculated stake',outstanding,stopped};
}
