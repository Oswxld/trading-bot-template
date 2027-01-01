import React, { useState } from 'react';
import { broadcasts, SOURCE_LABELS } from './broadcast-session.mjs';

const icons = {
    personal: 'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6L12 3ZM8.5 12l2.4 2.4 4.8-5',
    master: 'M9 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0M12 13v8M6.5 5a7 7 0 0 0 0 10M17.5 5a7 7 0 0 1 0 10M3.8 2.5a11 11 0 0 0 0 15M20.2 2.5a11 11 0 0 1 0 15',
    follow: 'M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM3 16V5a2 2 0 0 1 2-2h11M10 16l3-3 2 2 3-3',
    next: 'M5 12h14m-6-6 6 6-6 6',
    refresh: 'M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
    custom: 'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h2m4 0h12M10 4v4m5 2v4m-8 2v4',
    bulk: 'm12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
    manual: 'M4 3v17h17M7 15l5-6 3 3 6-7m-6 0h6v6',
};

export function Icon({ name }) {
    return <svg aria-hidden='true' viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor'
        strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d={icons[name]} /></svg>;
}

export function WorkspaceNavigation({ view, onView, registered, following, busy }) {
    const options = [
        ['personal', 'Personal trading', 'Trade independently'],
        ['master', registered ? 'Master dashboard' : 'Become a master', registered ? 'Manage your broadcast' : 'Share trades with followers'],
        ['follow', following ? 'My trader' : 'Copy a trader', following ? 'Manage copying and limits' : 'Choose who to follow'],
    ];
    return <nav className='ct-views' aria-label='Copy trading views'>
        {options.map(([key, title, description]) => (
            <button type='button' key={key} data-view={key} aria-pressed={view === key} disabled={busy}
                aria-label={title} onClick={() => onView(key)}>
                <span className='ct-tile'><Icon name={key} /></span>
                <span><strong>{title}</strong><small>{description}</small></span>
            </button>
        ))}
    </nav>;
}

function Terminal() {
    return <div className='ct-art' aria-hidden='true'>
        <div className='ct-orbit' />
        <div className='ct-terminal'>
            <div className='ct-glass'>
                {[29, 53, 36, 62, 44, 72].map((height, i) =>
                    <i key={height} style={{ height: height + '%', bottom: [12, 18, 26, 20, 31, 17][i] + '%' }} />)}
            </div>
            <div className='ct-keyboard'><b /><b /><b /><b /></div>
        </div>
        <span className='ct-shield'><Icon name='personal' /></span>
    </div>;
}

export function PersonalPanel({ accountId, accountType, getSessionToken, onView, following, onOpenTrader }) {

    const [changed, setChanged] = useState(false);
    function selection() {
        try { return broadcasts.capture(accountId, accountType, getSessionToken)?.sources ?? []; }
        catch { return null; }
    }
    const sources = changed ? null : selection();
    const sharing = Boolean(sources?.length);
    const shortcuts = ['custom', 'bulk', 'manual'].filter(key => sources && !sources.includes(key));
    function open(key) {
        const current = selection();
        if (!current || current.includes(key)) { setChanged(true); return; }
        onOpenTrader(key);
    }
    return <>
        <section className='ct-hero'>
            <div>
                <span className='ct-pill'>{!sources ? 'Check broadcast' : sharing ? 'Broadcasting in this tab' : 'Private in this tab'}</span>
                <h2>{!sources ? 'Review your broadcast first' : sharing ? 'Private trading tools' : 'Trade on your own'}</h2>
                {!sources ? <p>Check the broadcast status before opening a personal trader.</p> :
                    sharing ? <p>Sharing trades from <strong>{sources.map(id => SOURCE_LABELS[id]).join(', ')}</strong>. All other tools stay private.</p> :
                    <p>Your orders go directly to Deriv. Followers won’t receive copies of trades you place from this tab.</p>}
                {following && <p>Incoming copies from <strong>{following}</strong> can still reach your account. Manage them under My trader.</p>}
                {(!sources || sharing) && <button type='button' onClick={() => onView('master')}>Review broadcast</button>}
            </div>
            <Terminal />
        </section>
        {sources && onOpenTrader && <section className='ct-card ct-launch'>
            <h2>Private shortcuts</h2>
            <p className='ct-muted'>{shortcuts.length ? 'Opening a tool won’t place a trade.' :
                'Custom, Bulk and Manual Trader are all broadcasting. Pause and edit your selection to use one privately.'}</p>
            <div className='ct-shortcuts'>
                {shortcuts.map(key =>
                    <button type='button' key={key} onClick={() => open(key)}>
                        <Icon name={key} />{SOURCE_LABELS[key]}<Icon name='next' />
                    </button>)}
            </div>
        </section>}
    </>;
}
