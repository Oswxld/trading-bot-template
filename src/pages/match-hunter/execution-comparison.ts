import {DIAGNOSTIC_STAKE_CENTS, type DiagnosticSnapshot, type DiagnosticRow} from './execution-diagnostics';
import {PAPER_PAYOUT_MULTIPLIER} from './paper-session';
import {recoveryStake} from './recovery';

/** Read-only replay, never connected to purchase transport. Fixed stake on both
 * sides isolates timing; 9x gross paper payout is an explicit assumption.
 * Actual broker evidence is available ONLY for Engine A's purchased rounds.
 * Applying it to matched shadow rows is a counterfactual, not a B settlement.
 */
type Event={at:number;kind:'decision'|'local'|'broker';row:DiagnosticRow};
const comparable=(r:DiagnosticRow)=>r.status==='attempted'&&r.brokerLegs.length===3&&new Set(r.brokerLegs.map(l=>l.digit)).size===3&&r.brokerLegs.every(l=>r.digits.includes(l.digit))&&r.settledAtMonotonic!==null&&r.profitCents!==null;
const observable=(r:DiagnosticRow)=>!r.ambiguous&&r.observedDigit!==null&&r.targetReceivedAt!==null;
export function compareExecution(snapshot:DiagnosticSnapshot){
 const eligible=snapshot.rows.filter(r=>r.digits.length===3&&new Set(r.digits).size===3);
 // Stale, cooldown and risk blocks are not claimed as available dispatches.
 // Busy is the only difference this shadow is intended to model.
 const candidates=eligible.filter(r=>r.status==='attempted'||r.status==='busy-buy'||r.status==='busy-settlement'||r.status==='busy-finalizing');
 const events:Event[]=[];
 for(const r of candidates){
  events.push({at:r.receivedAt+(r.predictionMs??0),kind:'decision',row:r});
  if(observable(r))events.push({at:r.targetReceivedAt!,kind:'local',row:r});
  if(comparable(r))events.push({at:r.settledAtMonotonic!,kind:'broker',row:r});
 }
 const priority={broker:0,local:1,decision:2};
 events.sort((a,b)=>a.at-b.at||priority[a.kind]-priority[b.kind]);
 type LedgerEntry={row:DiagnosticRow;local:number|null;actual:number|null;decisionAt:number;debtAtDecision:number;previewStake:number};
 const ledger=new Map<string,LedgerEntry>();
 // Replace a round's provisional value, then fold in original round order.
 // A late loss is never double-counted; later already-earned profits may offset it.
 const debt=()=>{let n=0;for(const l of ledger.values()){const p=l.actual??l.local;if(p!==null)n=Math.max(0,n-p);}return n;};
 let peakPending=0,lateCorrections=0,maxDelayTicks=0,maxDelayMs=0,falseWin=0,falseLoss=0,legConflicts=0,comparableRounds=0,tickConflicts=0,netCorrection=0;
 const corrections:{sourceEpoch:number;localProfitCents:number;brokerProfitCents:number;deltaCents:number;delayTicks:number;delayMs:number;debtBefore:number;debtAfter:number}[]=[];
 for(const event of events){
  const r=event.row;
  if(event.kind==='decision'){
   if(ledger.has(r.sourceId))continue;
   const d=debt();
   ledger.set(r.sourceId,{row:r,local:null,actual:null,decisionAt:event.at,debtAtDecision:d,previewStake:recoveryStake(DIAGNOSTIC_STAKE_CENTS,d,undefined,PAPER_PAYOUT_MULTIPLIER)});
  }else{
   const l=ledger.get(r.sourceId);if(!l)continue;
   if(event.kind==='local'){
    l.local=(r.digits.includes(r.observedDigit!)?PAPER_PAYOUT_MULTIPLIER-3:-3)*DIAGNOSTIC_STAKE_CENTS;
   }else if(l.actual===null){
    const before=debt();l.actual=r.profitCents!;
    if(l.local!==null&&l.local!==l.actual){
     const delayMs=Math.max(0,event.at-r.targetReceivedAt!);
     const delayTicks=snapshot.rows.filter(t=>t.receivedAt>r.targetReceivedAt!&&t.receivedAt<=event.at).length;
     lateCorrections++;netCorrection+=l.actual-l.local;maxDelayTicks=Math.max(maxDelayTicks,delayTicks);maxDelayMs=Math.max(maxDelayMs,delayMs);
     corrections.push({sourceEpoch:r.sourceEpoch,localProfitCents:l.local,brokerProfitCents:l.actual,deltaCents:l.actual-l.local,delayTicks,delayMs,debtBefore:before,debtAfter:debt()});
    }
   }
  }
  peakPending=Math.max(peakPending,[...ledger.values()].filter(l=>l.row.status==='attempted'&&l.actual===null).length);
 }
 for(const l of ledger.values()){
  const r=l.row;if(l.local===null||l.actual===null)continue;
  comparableRounds++;
  const localHit=r.digits.includes(r.observedDigit!),actualHit=r.brokerLegs.some(x=>x.status==='won');
  falseWin+=Number(localHit&&!actualHit);falseLoss+=Number(!localHit&&actualHit);
  legConflicts+=r.brokerLegs.filter(x=>(x.digit===r.observedDigit)!==(x.status==='won')).length;
  tickConflicts+=Number(r.exitEpochs.some(e=>e!==null&&e!==r.targetEpoch)||r.audit==='split-tick');
 }
 const attempted=eligible.filter(r=>r.status==='attempted'),observed=[...ledger.values()].filter(l=>l.local!==null);
 return {eligible:eligible.length,confirmedAttempts:attempted.length,confirmedPurchases:attempted.reduce((n,r)=>n+r.buyOutcomes.filter(x=>x==='confirmed').length,0),shadowIntents:ledger.size,additionalIntents:Math.max(0,ledger.size-attempted.length),shadowObserved:observed.length,shadowMissing:ledger.size-observed.length,shadowHits:observed.filter(l=>l.local!>0).length,confirmedSkippedHits:eligible.filter(r=>r.status!=='attempted'&&observable(r)&&r.digits.includes(r.observedDigit!)).length,shadowUnverified: [...ledger.values()].filter(l=>l.actual===null).length,comparableRounds,falseWin,falseLoss,legConflicts,tickConflicts,lateCorrections,maxDelayTicks,maxDelayMs,netCorrection,peakPending,modeledDebt:debt(),corrections,decisions:[...ledger.values()].map(l=>({sourceEpoch:l.row.sourceEpoch,decisionMs:l.decisionAt-l.row.receivedAt,debtAtDecision:l.debtAtDecision,previewStake:l.previewStake,localProfitCents:l.local,matchedBrokerProfitCents:l.actual}))};
}
export function comparisonJson(snapshot:DiagnosticSnapshot){return JSON.stringify({schema:'match-hunter-shadow-comparison-v1',assumptions:{stakeCents:DIAGNOSTIC_STAKE_CENTS,paperPayoutMultiplier:PAPER_PAYOUT_MULTIPLIER,shadowOnly:true,brokerEvidence:'Engine A matched rounds only'},baseline:snapshot,comparison:compareExecution(snapshot)},null,2);}
