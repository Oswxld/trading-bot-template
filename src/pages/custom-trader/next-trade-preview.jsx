import { describeNextTrade } from './next-trade-preview-model.mjs';
import {describeRecoveryAttempt} from './recovery-config-model.mjs';

export default function NextTradePreview({
    next, recoveryTelemetry, config, marketName, money, running, stopping, paused, statusLabel, statusDetail,
    statusTone, mobile, onStart, onStop, onResume, onReset,
}) {
    const preview = describeNextTrade(next, config, marketName, running, stopping);
    const recovery=describeRecoveryAttempt(recoveryTelemetry,config,preview,running,stopping,paused);
    return <section className="ct-next-preview ct-clay-card" aria-label="Next trade preview">
        <header className="ct-next-preview__header">
            <div className="ct-next-preview__heading">
                <span className="ct-next-preview__icon ct-clay-pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/></svg></span>
                <h2>Next Trade Preview</h2>
            </div>
            <span className="ct-next-preview__mode ct-clay-pill" data-recovery={preview.recovering}>
                {preview.recovering ? 'Recovery Trade' : preview.available ? 'Normal Trade' : 'No next trade'}
            </span>
        </header>
        <div className="ct-next-preview__order">
            <div><strong>{preview.contract}</strong><small>{preview.market}{preview.duration ? ' · ' + preview.duration : ''}</small></div>
            <div className="ct-next-preview__amount"><strong>{money(preview.stake)}</strong><small>Next stake</small></div>
        </div>
        <div className="ct-next-preview__status"><span>Status: <strong>{statusLabel}</strong></span><small>{preview.indicative ? 'Next slot · indicative' : paused ? 'Awaiting resume' : 'Updates with your rules'}</small></div>
        {recovery&&<div className="ct-recovery-live"><strong>{recovery.indicative?'Next slot · ':''}Recovery attempt {recovery.attempt} of {recovery.limit}</strong>{recovery.cycle!==null&&<small>Cycle P/L: {money(recovery.cycle)}</small>}</div>}
        <p className="ct-next-preview__detail" data-tone={statusTone} role="status">{statusDetail}</p>
        {!mobile && <div className="ct-next-preview__actions">
            {!running && <button type="button" className="ct-next-preview__start" disabled={stopping} onClick={onStart}><span aria-hidden="true">▶</span> Start Run</button>}
            {running && <button type="button" className="ct-next-preview__stop" disabled={stopping} onClick={onStop}><span aria-hidden="true">■</span> {stopping ? 'Stopping…' : 'Stop'}</button>}
            {running && paused && !stopping && <button type="button" className="ct-next-preview__resume" onClick={onResume}>▶ Resume</button>}
            <button type="button" className="ct-next-preview__reset" disabled={running} onClick={onReset}>↻ Reset Settings</button>
        </div>}
    </section>;
}
