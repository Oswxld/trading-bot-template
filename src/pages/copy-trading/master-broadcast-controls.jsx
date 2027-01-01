import React from 'react';
import { SOURCE_LABELS } from './broadcast-session.mjs';

const tools = Object.entries(SOURCE_LABELS);

function BroadcastSources({ dashboard, managed }) {
    const { sources, chooseSources, attached, busy } = dashboard;
    const toggle = id => chooseSources(sources.includes(id)
        ? sources.filter(source => source !== id)
        : [...sources, id]);
    return <fieldset className="ct-sources" disabled={busy || attached}>
        <legend>Broadcast sources</legend>
        <div className="ct-source-summary">
            <span role="status">{sources.length} of {tools.length} {attached ? 'broadcasting in this tab' : 'selected'}</span>
            {!attached && sources.length > 0 &&
                <button type="button" onClick={() => chooseSources([])}>Clear selection</button>}
        </div>
        <div className="ct-source-grid">
            {tools.map(([id, label]) => {
                const selected = sources.includes(id);
                return <label key={id} className={selected ? 'ct-source is-selected' : 'ct-source'}>
                    <input type="checkbox" checked={selected} aria-label={label} onChange={() => toggle(id)} />
                    <span>{label}</span>
                    {attached && <small>{selected ? 'Sharing' : 'Private'}</small>}
                </label>;
            })}
        </div>
        <p className="ct-muted">{attached
            ? managed ? 'Pause All before changing tools. Pausing affects every tab.' : 'Switch to private trading before changing tools.'
            : 'Choose at least one tool for this tab. Unchecked tools stay private. Each tab chooses its own tools.'}</p>
        {sources.includes('analysis') && <p className="ct-muted">Analysis includes Next Digit and Over/Under.</p>}
        {sources.includes('bot') && <p className="ct-muted">Bot Builder includes strategies that use the same bot engine.</p>}
    </fieldset>;
}

export default function MasterBroadcastControls({ dashboard, enabled }) {
    const b = dashboard.data?.broadcast;
    const state = b?.state;
    const canChange = enabled && !dashboard.busy && b?.managed === true;
    const ready = enabled && !dashboard.busy && b?.configured && dashboard.sources.length > 0;
    return <div className="ct-broadcast">
        <p className="ct-muted" role="status">{!enabled ? 'Broker dashboard not configured' :
            !b ? 'Broadcast status not loaded' : !b.configured ? 'Broker copying not configured' :
            b.managed ? 'Broker broadcasting: ' + state : 'Broker copying enabled by server configuration'}</p>
        {state === 'active' && <p className="ct-muted" role="status">{dashboard.attached ?
            'This tab is broadcasting. Other tabs must join separately.' :
            dashboard.data.privateTab ? 'Personal trading selected for this tab.' :
            'This tab is not broadcasting. After a reload, choose how to continue before trading.'}</p>}
        {enabled && b?.configured && <BroadcastSources dashboard={dashboard} managed={b.managed} />}
        <div className="ct-controls">
            {state === 'active' && !dashboard.attached &&
                <button type="button" className="ct-primary" disabled={!ready} onClick={dashboard.attach}>Broadcast in this tab</button>}
            {((state === 'active' && (!dashboard.attached || !b.managed)) || (!b && dashboard.error)) &&
                <button type="button" disabled={dashboard.busy} onClick={dashboard.detach}>Trade privately in this tab</button>}
            {(!b || ['inactive','stopped'].includes(state)) &&
                <button type="button" disabled={!canChange || !ready} className="ct-primary" onClick={() => dashboard.broadcast('start')}>Start Broadcasting</button>}
            {state === 'active' && b.managed &&
                <button type="button" disabled={!canChange} onClick={() => dashboard.broadcast('pause')}>Pause All</button>}
            {state === 'paused' &&
                <button type="button" className="ct-primary" disabled={!canChange || !ready} onClick={() => dashboard.broadcast('resume')}>Resume All</button>}
            {['active','paused'].includes(state) && b.managed &&
                <button type="button" disabled={!canChange} onClick={() => dashboard.broadcast('stop')}>Stop Broadcasting</button>}
            <button type="button" disabled={!enabled || dashboard.busy} onClick={() => dashboard.refresh()}>Refresh activity</button>
        </div>
        <p className="ct-muted">Pause and Stop affect future copies. Contracts already submitted remain open. Followers must authorise copying separately.</p>
    </div>;
}
