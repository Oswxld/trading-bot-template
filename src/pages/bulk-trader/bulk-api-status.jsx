import { useEffect, useState } from 'react';
import { describeCapacity, capacityStatus } from './bulk-cooldown';
import BulkClayApiCard from './bulk-clay-api-card';

// Poll the actual rolling windows rather than decrementing a guessed timer.
// Only this compact strip rerenders on the countdown interval.
export default function BulkApiStatus({ readBudget, isConnected, running, waiting, open, reserved, maxOpen, simulated, compact = false, simple = false, clay = false, pending, unconfirmed, sessionReason }) {
    const [sample, setSample] = useState(() => ({ budget: readBudget(), connected: isConnected() }));
    useEffect(() => {
        const refresh = () => setSample({ budget: readBudget(), connected: isConnected() });
        refresh();
        const timer = setInterval(refresh, 250);
        return () => clearInterval(timer);
    }, [readBudget, isConnected]);
    if(clay)return <BulkClayApiCard sample={sample} running={running} waiting={waiting} open={open} reserved={reserved} pending={pending} unconfirmed={unconfirmed} maxOpen={maxOpen} simulated={simulated} sessionReason={sessionReason}/>;
    const state = describeCapacity(sample.budget, sample.connected, simulated?2:1);
    const { title, detail: next } = capacityStatus(state, running, waiting, simulated);
    const diagnostic = state.lastRateLimit;
    const settlementText = open>0 ? (state.settlementWaitMs>0 ? ' Live settlement updates remain active; direct status checks resume when shared API capacity returns.' : ' Existing contracts: settlement checks have priority and can continue within the shared allowance.') : '';
    const diagnosticText = diagnostic && ['broker','both'].includes(state.reason) ? ' · Last rate-limit code: '+diagnostic.code+' · Request: '+diagnostic.requestType+' · '+(diagnostic.source==='broker-response'?'Broker response':'API/SDK error') : '';
    if(simple)return <div className='bulk-trader__simple-api' aria-label='Bulk Trader API status'>
        <span>Open: <b>{open}/{maxOpen}</b></span>
        <details><summary>{!state.ready?title+' '+(state.waitMs>0?state.countdown:''):'API details'}</summary>
            <small>{state.ready?next:'New purchases require a fresh click when capacity returns. No remaining orders are queued.'}{settlementText}{diagnosticText}</small>
            <small>Requests/min: {sample.budget.minuteUsed}/{sample.budget.minuteLimit} · Unresolved: {reserved}</small>
            <small>Requests/hour: {sample.budget.hourUsed}/{sample.budget.hourLimit}</small>
        </details>
        {reserved>0&&<span title='Includes pending or unconfirmed requests'>Pending: {reserved}</span>}
    </div>;
    return <div className={'bulk-trader__api-status ' + (state.ready && waiting !== 'open' ? 'is-ready' : 'is-waiting')}
        aria-label='Bulk Trader API status'>
        <div className='bulk-trader__api-status-heading'>
            <strong role='status'>● {title}</strong>
            {sample.connected && !state.ready && state.waitMs > 0 &&
                <span className='bulk-trader__cooldown-clock' aria-label='API cooldown countdown'>{state.countdown}</span>}
        </div>
        {compact ? <details className='bulk-trader__mobile-api-details'>
            <summary>Open {open}/{maxOpen} · Reserved {reserved} · API details</summary>
            <div className='bulk-trader__api-status-metrics'>
                <span>Requests/min: <b>{sample.budget.minuteUsed}/{sample.budget.minuteLimit}</b></span>
                <span>Requests/hour (local): <b>{sample.budget.hourUsed}/{sample.budget.hourLimit}</b></span>
            </div>
            <small>{next}{settlementText}{diagnosticText} {!state.ready && sample.connected && 'Countdown estimates capacity for a direct buy; broker limits may change.'}</small>
        </details> : <>
        <div className='bulk-trader__api-status-metrics'>
            <span>Open: <b>{open}/{maxOpen}</b></span>
            <span>Reserved / unresolved: <b>{reserved}</b></span>
            <span>Requests/min: <b>{sample.budget.minuteUsed}/{sample.budget.minuteLimit}</b></span>
            <span>Requests/hour (local): <b>{sample.budget.hourUsed}/{sample.budget.hourLimit}</b></span>
        </div>
        <small>{next}{settlementText}{diagnosticText} {!state.ready && sample.connected && 'Countdown estimates capacity for a direct buy; broker limits may change.'}</small>
        </>}
        {compact && !state.ready && <small>{next}{settlementText}</small>}
    </div>;
}
