import type {LocalBrokerReport} from './local-broker-session';
import {DIAGNOSTIC_TICKS,DIAGNOSTIC_ROUNDS,DIAGNOSTIC_SECONDS,DIAGNOSTIC_LOSS_CENTS,DIAGNOSTIC_STAKE_CENTS} from './execution-diagnostics';
import {DEMO_RECOVERY_MAX_STAKE_CENTS} from './local-recovery-plan';
export function LocalDemoPanel({report,canRun,onRun,onStop}:{report:LocalBrokerReport|null;canRun:boolean;onRun:(recovery?:boolean)=>void;onStop:()=>void}){
 const ms=(v:number|null|undefined)=>v==null?'—':v.toFixed(1)+' ms';
 const download=()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify({schema:'match-hunter-local-broker-v2',local:{...report,accountId:undefined}},null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='match-hunter-engine-b-run-'+(report.startedAt??Date.now())+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return <details className='mh-card mh-setting-card' open={report?.running||report?.normalRun?true:undefined}>
  <summary className='mh-setting-header'><span className='mh-setting-caption'><strong>{report?.normalRun?'Engine B · automatic diagnostics':'Engine B · execution diagnostics'}</strong><small>{report?.normalRun?'Normal '+report.kind+' run · actual confirmations':'Normal Run captures diagnostics automatically'}</small></span></summary>
  <div className='mh-fields'>
   <p>Press the main Run button on a verified account to trade with your configured settings and automatically collect the report below. Optional diagnostic tests are Demo-only and place broker orders that can be copied if the selected account is a master.</p>
   {!report?.normalRun&&<><p>Actual Demo purchases only, with no pending-round count cap. Both tests use ${(DIAGNOSTIC_STAKE_CENTS/100).toFixed(2)} per digit and at most {DIAGNOSTIC_TICKS} observations, {DIAGNOSTIC_ROUNDS} attempted rounds, {DIAGNOSTIC_SECONDS/60} minutes and ${(DIAGNOSTIC_LOSS_CENTS/100).toFixed(2)} net loss including reserved exposure. The fixed-stake comparison does not increase stakes. The separate recovery test uses actual acknowledged payouts as a historical estimate and recalculates from the corrected ledger.</p>
   <button className='mh-plan-apply' type='button' disabled={!canRun} onClick={()=>onRun(false)}>Run Local Latency Test (Demo)</button>
   <button className='mh-plan-apply' type='button' disabled={!canRun} onClick={()=>onRun(true)}>Run Local Recovery Test (Demo)</button>
   <p>Recovery test only: maximum ${(DEMO_RECOVERY_MAX_STAKE_CENTS/100).toFixed(2)} per digit; stops if a calculated recovery exceeds that ceiling or the remaining loss budget. No provisional profits are treated as spendable balance.</p></>}
   {report?.running&&<button type='button' onClick={onStop}>{report.normalRun?'Stop trading':'Stop local test'}</button>}
   {report&&<>
    <p role='status'>{report.running?'Running':'Ended'} · {report.normalRun?'Normal '+report.kind+' run':report.recoveryEnabled?'Recovery experiment':'Fixed-stake test'} · {report.reason} · {report.symbol} · {report.model} · sample {report.sampleSize??'—'}</p>
    <p role='status'>Next intended stake: {report.nextStakeCents===null?'Blocked':(report.nextStakeCents/100).toFixed(2)+' USD'} · {report.nextStakeReason}</p>
    {!report.normalRun&&<progress max={DIAGNOSTIC_TICKS} value={report.observations} aria-label='Local diagnostic observations'/>}
    <table><thead><tr><th>Metric</th><th>Engine B</th></tr></thead><tbody>{[
      ['Observed ticks',report.observations],['Eligible forecasts',report.eligible],['Attempted rounds',report.attempted],
      ['Confirmed purchases',report.purchases],['Skipped: buys pending',report.skippedBuy],['Skipped: cooldown',report.skippedCooldown],
      ['Skipped prediction hits',report.skippedHits],['Off-target rounds',report.offTarget],['Split-tick rounds',report.splitTick],
      ['Purchase reply median',ms(report.buyReplyMedianMs)],['Purchase reply p95',ms(report.buyReplyP95Ms)],
      ['Target-to-settlement median',ms(report.settlementMedianMs)],['Target-to-settlement p95',ms(report.settlementP95Ms)],
      ['Peak pending rounds',report.peakPending],['False local wins',report.falseWins],['False local losses',report.falseLosses],
      ['Outcome / payout conflicts',report.conflicts],['Confirmed P/L (USD)',(report.profitCents/100).toFixed(2)]
    ].map(([label,value])=><tr key={label}><th scope='row'>{label}</th><td>{value}</td></tr>)}</tbody></table>
    {report.transportDiagnostics&&<><p>Shared settlement stream: {report.transportDiagnostics.streamStatus} · Stream-confirmed contracts: {report.transportDiagnostics.settlement?.subscriptionConfirmations??0} · Individual lookup attempts: {report.transportDiagnostics.settlement?.lookupAttempts??0}</p><p>Cooldown windows: {report.transportDiagnostics.cooldowns.length} · Broker/SDK rate-limit notices: {report.transportDiagnostics.brokerRateLimits.length}. Full request-budget evidence is included in the download.</p></>}
    <p>Outstanding rounds: {report.pending} · Unresolved purchase evidence: {report.unresolved} · Reserved exposure: ${(report.reservedCents/100).toFixed(2)} · Modeled recovery debt: ${(report.provisionalDebtCents/100).toFixed(2)}</p>
    <p>Skipped stale: {report.skippedStale} · Risk-blocked: {report.skippedRisk} · Corrected outcomes: {report.corrections} · Longest correction delay: {report.maxCorrectionDelayTicks} observed ticks ({ms(report.maxCorrectionDelayMs)})</p>
    <button className='mh-plan-apply' type='button' onClick={download} >{report.normalRun?'Download automatic diagnostics':'Download independent Demo report'}</button>
   </>}
  </div>
 </details>;
}
