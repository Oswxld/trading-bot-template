import {pairedA,downloadPaired} from './paired-demo-report';
import {compareExecution,comparisonJson} from './execution-comparison';
import {diagnosticSummary,diagnosticCsv,DIAGNOSTIC_TICKS,DIAGNOSTIC_ROUNDS,DIAGNOSTIC_STAKE_CENTS,DIAGNOSTIC_LOSS_CENTS,DIAGNOSTIC_SECONDS,type DiagnosticSnapshot} from './execution-diagnostics';
const ms=(n:number|null)=>n===null?'—':n.toFixed(1)+' ms';
export function DiagnosticsPanel({snapshot,canRun,running,reason,onRun}:{snapshot?:DiagnosticSnapshot;canRun:boolean;running:boolean;reason:string;onRun:()=>void}){
 const s=snapshot?diagnosticSummary(snapshot):null;
 const comparison=snapshot?compareExecution(snapshot):null;
 const download=(json=false)=>{if(!snapshot)return;const url=URL.createObjectURL(new Blob([json?comparisonJson(snapshot):diagnosticCsv(snapshot)],{type:json?'application/json':'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='match-hunter-'+(json?'comparison-':'confirmed-baseline-')+snapshot.startedAt+(json?'.json':'.csv');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return <details className='mh-card mh-setting-card' open={running?true:undefined}>
  <summary className='mh-setting-header'><span className='mh-setting-caption'><strong>Execution Diagnostics</strong><small>Confirmed-settlement baseline · Demo only</small></span></summary>
  <div className='mh-fields'>
   <p>Places actual virtual-money Demo contracts only after you press Run Latency Test. Recovery is off. Fixed ${(DIAGNOSTIC_STAKE_CENTS/100).toFixed(2)} per digit; stops at {DIAGNOSTIC_TICKS} observed ticks, {DIAGNOSTIC_ROUNDS} synchronized rounds, ${(DIAGNOSTIC_LOSS_CENTS/100).toFixed(2)} session loss limit, {DIAGNOSTIC_SECONDS/60} minutes or earlier safety stop. Pending purchases still reconcile.</p>
   <button type='button' className='mh-plan-apply' disabled={!canRun} onClick={onRun}>Run Latency Test (Demo)</button>
   {!canRun&&!running&&<p>Connect a verified Demo USD account, wait for a fresh prediction and finish any active run first.</p>}
   {s&&snapshot&&<>
    <p role='status'>{running?'Collecting baseline':'Baseline ended'} · {reason} · {snapshot.symbol} · {snapshot.model} · sample {snapshot.sampleSize??'—'}</p>
    <progress aria-label='Diagnostic observations' max={DIAGNOSTIC_TICKS} value={s.observed}/>
    <div className='mh-metrics'>{[
      ['Observed ticks',s.observed+'/'+DIAGNOSTIC_TICKS],['Eligible predictions',s.eligible],['Attempted rounds',s.attempted],['Synchronized',s.synchronized],['Off-target',s.offTarget],['Split tick',s.split],['Incomplete / unverified',s.unverified],['No final audit',s.pending],['Skipped: purchase pending',s.busyBuy],['Skipped: settlement pending',s.busySettlement],['Skipped: finalizing',s.busyFinalizing],['Skipped: cooldown',s.cooldown],['Skipped prediction hits',s.skippedHits],['Synchronized / audited',s.synchronized+s.offTarget+s.split+s.unverified?((100*s.synchronized/(s.synchronized+s.offTarget+s.split+s.unverified)).toFixed(1)+'%'):'—']
     ].map(([label,value])=><div className='mh-metric' key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <h3>Timing · median / p95 (samples)</h3>
    <div className='mh-metrics'>{[['Prediction calculation',s.prediction],['Tick callback → buy invocation',s.dispatchPreparation],['Buy invocation → confirmed reply',s.buyReply],['Target tick → all verified results',s.settlement],['Target tick → engine ready',s.ready]].map(([label,m])=>{const metric=m as typeof s.prediction;return <div className='mh-metric' key={String(label)}><span>{String(label)}</span><strong>{ms(metric.median)} / {ms(metric.p95)}</strong><small>{metric.count} samples</small></div>;})}</div>
    <p>Browser-monotonic elapsed times, not server processing or network-only measurements. The settlement metric includes reconciliation and may be negative when broker results arrive before the public feed. Off-target and split rounds are shown separately. A skipped hit is not a trade or profit.</p>
    <button type='button' className='mh-plan-apply' onClick={()=>download()} disabled={!s.observed}>Download baseline CSV</button>
    <button type='button' className='mh-plan-apply' disabled={!s.observed} onClick={()=>downloadPaired(pairedA(snapshot,!running))}>Export paired A report</button>
    {comparison&&<section aria-label='Execution comparison lab'>
     <h3>Execution Comparison Lab</h3>
     <p>A: actual confirmed Demo execution. B: read-only local shadow, with no pending-round cap and no extra purchases. The same recorded window is replayed in event order; early safety stops can shorten it. B does not simulate API throttling or prove fills.</p>
     <div className='mh-metrics'>{[
      ['Shared eligible predictions',comparison.eligible],
      ['A · attempted rounds',comparison.confirmedAttempts],
      ['A · confirmed purchases',comparison.confirmedPurchases],
      ['B · hypothetical round intents',comparison.shadowIntents],
      ['B · additional intents while A busy',comparison.additionalIntents],
      ['B · observed target outcomes',comparison.shadowObserved],
      ['B · observed prediction hits',comparison.shadowHits],
      ['B · missing target observations',comparison.shadowMissing],
      ['A · skipped prediction hits',comparison.confirmedSkippedHits],
      ['Matched rounds with both outcomes',comparison.comparableRounds],
      ['Local false wins',comparison.falseWin],['Local false losses',comparison.falseLoss],
      ['Individual leg conflicts',comparison.legConflicts],['Exit tick conflicts',comparison.tickConflicts],
      ['Late P/L corrections (matched)',comparison.lateCorrections],
      ['Max correction delay · observed ticks',comparison.maxDelayTicks],
      ['Max correction delay · ms',comparison.maxDelayMs.toFixed(1)],
      ['Matched pending peak',comparison.peakPending],
      ['B · intents without actual evidence',comparison.shadowUnverified],
      ['Modeled correction delta (USD)',(comparison.netCorrection/100).toFixed(2)],
      ['Modeled outstanding recovery (USD)',(comparison.modeledDebt/100).toFixed(2)]
     ].map(([label,value])=><div className='mh-metric' key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
     <p>Recovery preview is hypothetical: fixed stakes with assumed 9× gross payout. Matched broker P/L replaces the provisional value once; unmatched shadow outcomes never count as confirmed funds. The preview is not applied to actual trades.</p>
     {comparison.corrections.slice(-5).reverse().map(r=><p key={r.sourceEpoch}>Source {r.sourceEpoch} · correction ${(r.deltaCents/100).toFixed(2)} · {r.delayTicks} observed ticks later · modeled debt ${(r.debtBefore/100).toFixed(2)} → ${(r.debtAfter/100).toFixed(2)}</p>)}
     <button type='button' className='mh-plan-apply' disabled={!s.observed} onClick={()=>download(true)}>Download comparison JSON</button>
    </section>}
    <div className='mh-paper-history'>{snapshot.rows.slice(-10).reverse().map(r=><p key={r.sourceId}>{r.sourceEpoch} · {r.digits.join('/')||'—'} · {r.status} · {r.audit||'—'} · exit {r.exitEpochs.join('/')||'—'} · target {r.targetEpoch}</p>)}</div>
   </>}
  </div>
 </details>;
}
