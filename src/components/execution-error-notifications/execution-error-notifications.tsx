import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { dismissTradingExecutionError, getTradingExecutionErrors, subscribeTradingExecutionErrors } from '@/services/trading-execution-errors';
import './execution-error-notifications.scss';

export default function ExecutionErrorNotifications({dark}: {dark: boolean}) {
    const items = useSyncExternalStore(subscribeTradingExecutionErrors, getTradingExecutionErrors, getTradingExecutionErrors);
    if (!items.length) return null;
    return createPortal(
        <section className="execution-errors" data-dark={dark} aria-label="Trading execution errors">
            {items.map(item => <article className="execution-errors__notice" key={item.id}>
                <svg className="execution-errors__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path strokeLinecap="round" d="M12 7.5v5.5m0 3.5h.01"/></svg>
                <div role="alert" className="execution-errors__copy"><strong>{item.source} · Execution issue</strong><p>{item.message}</p></div>
                <button type="button" aria-label={'Dismiss '+item.source+' error'} onClick={()=>dismissTradingExecutionError(item.id)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
            </article>)}
        </section>, document.body
    );
}
