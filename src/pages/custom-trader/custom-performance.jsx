import {customPerformance} from './custom-performance-model.mjs';
const count=n=>Number.isFinite(n)?n.toLocaleString():'—';
const rate=n=>Number.isFinite(n)?n.toFixed(1)+'%':'—';
export default function CustomPerformance({records,state,money,statusLabel,statusDetail,statusTone,config,authorized,validation,nextTrade}){
    const p=customPerformance(records,state),s=p.session,o=p.overall;
    const metric=(label,value,tone='neutral')=><div key={label} className={'ct-performance-metric ct-performance-metric--'+tone}><dt>{label}</dt><dd>{value}</dd></div>;
    return <section className="ct-performance" aria-label="Current run performance">
        <div className="ct-performance-status" data-tone={statusTone} role="status"><strong>{statusLabel}</strong><span>{statusDetail}</span></div>
        {p.hasSession?<><dl className="ct-performance-grid">
            {metric('Win rate',rate(s.winRate),'mint')}
            {metric('Trades settled',count(s.settled))}
            {metric('Wins / losses',count(s.wins)+' W / '+count(s.losses)+' L','lavender')}
            {metric('Maximum drawdown',money(state.maxDrawdown),'peach')}
            {metric('Current drawdown',money(state.drawdown))}
            {metric('Peak profit',money(state.peak),'mint')}
            {metric('Open contracts',count(s.open))}
            {metric('Runs remaining',count(p.remaining))}
        </dl><div className="ct-performance-progress"><div><strong>Trade progress</strong><span>{count(s.settled)} / {count(p.limit)} settled</span></div>
            <progress aria-label="Settled trade progress" max={100} value={p.progress??undefined}/>
            <small>{count(p.dispatched)} dispatched · {count(s.confirmed)} verified purchases. Remaining runs use the dispatch limit, not settlements.</small>
        </div></>:<div className="ct-performance-empty"><span className="ct-performance-empty-icon" aria-hidden="true">↗</span><h3>Ready when you are!</h3><p>Configure your trading rules and start a session to see your performance here.</p><small>{!authorized?'Connect a trading account before starting.':validation||'Your rules are ready to run.'}</small></div>}
        {(o.unconfirmed+o.unverified)>0&&<p className="ct-performance-warning" role="alert">{count(o.unconfirmed+o.unverified)} order(s) require verification. Check the account statement.</p>}
        <details className="ct-performance-more"><summary>More statistics</summary>
            <h4>Current run</h4>
            <dl className="ct-performance-grid">
                {metric('Dispatched orders',count(p.dispatched))}
                {metric('Confirmed purchases',p.hasSession?count(s.confirmed):'—')}
                {metric('Pending orders',p.hasSession?count(s.pending):'—')}
                {metric('In flight',p.hasSession?count(state.open):'—')}
                {metric('Ticks processed',p.hasSession?count(state.ticks):'—')}
                {metric('Last digit',p.hasSession?state.digit??'—':'—')}
                {metric('Trailing stop',p.hasSession?(state.trail!=null?money(state.trail):'Not activated'):'—')}
                {metric('Total stake',p.hasSession?money(s.totalStake):'—')}
                {metric('Realised payout',p.hasSession?money(s.totalPayout):'—')}
                {metric('Next trade',state.running?nextTrade||'—':'—')}
                {metric('Unconfirmed / unverified',p.hasSession?count(s.unconfirmed+s.unverified):'—')}
            </dl>
            <h4>Overall recorded results</h4>
            <dl className="ct-performance-grid">
                {metric('Trades purchased',count(o.confirmed))}
                {metric('Settled contracts',count(o.settled))}
                {metric('Open contracts',count(o.open))}
                {metric('Win rate',rate(o.winRate),'mint')}
                {metric('Wins / losses',count(o.wins)+' W / '+count(o.losses)+' L','lavender')}
                {metric('Total stake',money(o.totalStake))}
                {metric('Realised payout',money(o.totalPayout))}
            </dl><p>Overall figures cover locally retained Custom Trader runs for this account in this browser tab, not the full account statement. Payout and P/L count verified settlements only.</p>
        </details>
    </section>;
}
