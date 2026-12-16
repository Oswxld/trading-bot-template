import {pairedB,downloadPaired} from './paired-demo-report';
import type {LocalDemoReport} from './local-demo-session';
import type {DiagnosticSnapshot} from './execution-diagnostics';
import {diagnosticSummary,DIAGNOSTIC_TICKS,DIAGNOSTIC_ROUNDS,DIAGNOSTIC_SECONDS,DIAGNOSTIC_LOSS_CENTS,DIAGNOSTIC_STAKE_CENTS} from './execution-diagnostics';
import {DEMO_RECOVERY_MAX_STAKE_CENTS} from './local-recovery-plan';
export function LocalDemoPanel({report,baseline,canRun,onRun,onStop}:{report:LocalDemoReport|null;baseline?:DiagnosticSnapshot;canRun:boolean;onRun:(recovery?:boolean)=>void;onStop:()=>void}){
 const compatible=!!(baseline&&report&&!report.normalRun&&!report.recoveryEnabled&&baseline.symbol===report.symbol&&baseline.model===report.model&&baseline.sampleSize===report.sampleSize);
 const matchedBaseline=compatible?baseline:undefined;
 const a=matchedBaseline?diagnosticSummary(matchedBaseline):null;
 const ms=(v:number|null|undefined)=>v==null?'—':v.toFixed(1)+' ms';
 const download=()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify({schema:report.normalRun?'match-hunter-normal-demo-v1':'match-hunter-independent-demo-v1',local:report.normalRun?{...report,accountId:undefined}:report,baseline:matchedBaseline??null,comparison:report.normalRun?'automatic diagnostics from normal run':'separate windows',compatible},null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=report.normalRun?'match-hunter-engine-b-run-'+(report.startedAt??Date.now())+'.json':'match-hunter-demo-comparison.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return <details className='mh-card mh-setting-card' open={report?.running||report?.normalRun?true:undefined}>
  <summary className='mh-setting-header'><span className='mh-setting-caption'><strong>{report?.normalRun?'Engine B · automatic diagnostics':'Engine B · execution diagnostics'}</strong><small>{report?.normalRun?'Normal Demo run · actual confirmations':'Normal Run captures diagnostics automatically'}</small></span></summary>
  <div className='mh-fields'>
   <p>Press the main Run button on a Demo account to trade with your configured settings and automatically collect the report below. The optional tests are bounded experiments, not the normal run.</p>
   {!report?.normalRun&&<><p>Actual Demo purchases only, with no pending-round count cap. Both tests use ${(DIAGNOSTIC_STAKE_CENTS/100).toFixed(2)} per digit and at most {DIAGNOSTIC_TICKS} observations, {DIAGNOSTIC_ROUNDS} attempted rounds, {DIAGNOSTIC_SECONDS/60} minutes and ${(DIAGNOSTIC_LOSS_CENTS/100).toFixed(2)} net loss including reserved exposure. The fixed-stake comparison does not increase stakes. The separate recovery test uses actual acknowledged payouts as a historical estimate and recalculates from the corrected ledger.</p>
   <p>Run A and B separately on the selected Demo account. The current connection supports one active account; these are different market windows, not a simultaneous paired experiment.</p>
   <button className='mh-plan-apply' type='button' disabled={!canRun} onClick={()=>onRun(false)}>Run Local Latency Test (Demo)</button>
   <button className='mh-plan-apply' type='button' disabled={!canRun} onClick={()=>onRun(true)}>Run Local Recovery Test (Demo)</button>
   <p>Recovery test only: maximum ${(DEMO_RECOVERY_MAX_STAKE_CENTS/100).toFixed(2)} per digit; stops if a calculated recovery exceeds that ceiling or the remaining loss budget. No provisional profits are treated as spendable balance.</p></>}
   {report?.running&&<button type='button' onClick={onStop}>{report.normalRun?'Stop trading':'Stop local test'}</button>}
   {report&&<>
    <p role='status'>{report.running?'Running':'Ended'} · {report.normalRun?'Normal Demo run':report.recoveryEnabled?'Recovery experiment':'Fixed-stake comparison'} · {report.reason} · {report.symbol} · {report.model} · sample {report.sampleSize??'—'}</p>
    {report.normalRun||report.recoveryEnabled?<p role='status'>{report.normalRun?'Automatic diagnostics.':'Recovery experiment: not directly comparable with the fixed-stake Engine A baseline.'} Next intended stake: {report.nextStakeCents===null?'Blocked':(report.nextStakeCents/100).toFixed(2)+' USD'} · {report.nextStakeReason}</p>:baseline&&!compatible&&<p role='status'>Baseline market, model or sample size differs. Run a matching Engine A diagnostic before comparing numerical results.</p>}
    {!report.normalRun&&<progress max={DIAGNOSTIC_TICKS} value={report.observations} aria-label='Local diagnostic observations'/>}
    <table><thead><tr><th>Metric</th><th>A · confirmed</th><th>B · local</th></tr></thead><tbody>{[
      ['Observed ticks',a?.observed??'—',report.observations],
      ['Eligible forecasts',a?.eligible??'—',report.eligible],
      ['Attempted rounds',a?.attempted??'—',report.attempted],
      ['Confirmed purchases',matchedBaseline?.rows.reduce((n,r)=>n+r.buyOutcomes.filter(x=>x==='confirmed').length,0)??'—',report.purchases],
      ['Skipped: buys pending',a?.busyBuy??'—',report.skippedBuy],
      ['Skipped: settlement pending',a?.busySettlement??'—',0],
      ['Skipped: cooldown',a?.cooldown??'—',report.skippedCooldown],
      ['Skipped prediction hits',a?.skippedHits??'—',report.skippedHits],['Off-target rounds',a?.offTarget??'—',report.offTarget],['Split-tick rounds',a?.split??'—',report.splitTick],
      ['Purchase reply median',ms(a?.buyReply.median),ms(report.buyReplyMedianMs)],['Purchase reply p95',ms(a?.buyReply.p95),ms(report.buyReplyP95Ms)],['Target-to-settlement median',ms(a?.settlement.median),ms(report.settlementMedianMs)],['Target-to-settlement p95',ms(a?.settlement.p95),ms(report.settlementP95Ms)],
      ['Peak pending rounds',a?Math.min(a.attempted,1):'—',report.peakPending],
      ['False local wins','—',report.falseWins],['False local losses','—',report.falseLosses],['Outcome / payout conflicts','—',report.conflicts],
      ['Confirmed P/L (USD)',matchedBaseline?(matchedBaseline.rows.reduce((n,r)=>n+(r.profitCents??0),0)/100).toFixed(2):'—',(report.profitCents/100).toFixed(2)]
    ].map(([label,aValue,bValue])=><tr key={label}><th scope='row'>{label}</th><td>{aValue}</td><td>{bValue}</td></tr>)}</tbody></table>
    {report.transportDiagnostics&&<><p>Shared settlement stream: {report.transportDiagnostics.streamStatus} · Stream-confirmed contracts: {report.transportDiagnostics.settlement?.subscriptionConfirmations??0} · Individual lookup attempts: {report.transportDiagnostics.settlement?.lookupAttempts??0}</p><p>Cooldown windows: {report.transportDiagnostics.cooldowns.length} · Broker/SDK rate-limit notices: {report.transportDiagnostics.brokerRateLimits.length}. Full request-budget evidence is included in the download.</p></>}
    <p>Outstanding rounds: {report.pending} · Unresolved purchase evidence: {report.unresolved} · Reserved exposure: ${(report.reservedCents/100).toFixed(2)} · Modeled recovery debt: ${(report.provisionalDebtCents/100).toFixed(2)}</p>
    <p>Skipped stale: {report.skippedStale} · Risk-blocked: {report.skippedRisk} · Corrected outcomes: {report.corrections} · Longest correction delay: {report.maxCorrectionDelayTicks} observed ticks ({ms(report.maxCorrectionDelayMs)})</p>
    <button className='mh-plan-apply' type='button' onClick={download} >{report.normalRun?'Download automatic diagnostics':'Download independent Demo report'}</button>
    {!report.normalRun&&!report.recoveryEnabled&&<button className='mh-plan-apply' type='button' disabled={!report.eligible} onClick={()=>downloadPaired(pairedB(report))}>Export paired B report</button>}
   </>}
  </div>
 </details>;
}
