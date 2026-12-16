// Shared financial presentation for the configuration workspace and reports.
export default function CustomFinancialHeadlines({sessionPnl,overallPnl,currency,simulated}){
    const money=value=>value==null||!Number.isFinite(Number(value))?'—':(Number(value)>0?'+':'')+Number(value).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+' '+currency;
    const tone=value=>Number(value)>0?'positive':Number(value)<0?'negative':'neutral';
    return <section className="ct-financial-headlines ct-clay-financial-headlines" aria-label="Session and overall financial results">
        <article className="ct-financial-headline">
            <span className="ct-financial-label">Session P/L</span>
            <strong data-tone={tone(sessionPnl)}>{money(sessionPnl)}</strong>
            <small>{sessionPnl==null?'No active session':'Current / latest run'}</small>
            <span className="ct-financial-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M21 10h-6a2 2 0 0 0 0 4h6"/></svg></span>
        </article>
        <article className="ct-financial-headline">
            <span className="ct-financial-label">Overall Net P/L</span>
            <strong data-tone={tone(overallPnl)}>{money(overallPnl)}</strong>
            <small>Locally recorded runs · this account</small>
            <span className="ct-financial-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 19h18M5 15l5-5 4 3 5-8M15 5h4v4"/></svg></span>
        </article>
        {simulated&&<span className="ct-financial-simulated">SIMULATED · No real funds</span>}
    </section>;
}
