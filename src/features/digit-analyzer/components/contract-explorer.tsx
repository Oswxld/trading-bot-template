import { useMemo, useState } from 'react';
import { filterExplorerRows } from '../services/contract-intelligence';
import { validExplorerTransfer } from './explorer-transfer';
import type { ExplorerFamily, ExplorerTransfer } from './explorer-transfer';

type Quote = { ask: number; payout: number; currency: string; at: number };
type Row = {
    key: string; side: string; barrier: number | null; baseline: number;
    probability: number | null; observed: number | null; uncertainty: number | null;
    multiplier: number | null; roi: number | null; risk: number | null;
    breakEven: number | null; quote: Quote | null; availability: string; sampleSize: number;
};
type Intelligence = {
    rows: Row[]; stake: number; currency?: string | null; simulated: boolean;
    newestQuoteAt: number | null; oldestQuoteAt: number | null; quotedCount: number;
    status: string; refresh: () => void;
};
type Props = {
    family: ExplorerFamily; onFamilyChange: (family: ExplorerFamily) => void;
    intelligence: Intelligence; symbol: string; locked: boolean; readOnly: boolean;
    onConfigure: (selection: ExplorerTransfer) => void;
};
const families: { key: ExplorerFamily; label: string; tone: string }[] = [
    {key:'parity',label:'Even & Odd',tone:'mint'},
    {key:'over-under',label:'Over & Under',tone:'lavender'},
    {key:'matches',label:'Matches & Differs',tone:'peach'},
];
const pct = (value: number | null, signed = false) => value === null || !Number.isFinite(value) ? '—' : (signed && value > 0 ? '+' : '') + (value * 100).toFixed(1) + '%';
const multiplier = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : value.toFixed(2) + '×';
const name = (row: Row) => row.side + (row.barrier === null ? '' : ' ' + row.barrier);
const tone = (value: number | null) => value === null || !Number.isFinite(value) || value === 0 ? 'neutral' : value > 0 ? 'positive' : 'negative';
const optionalFraction = (value: string) => value === '' ? null : Number(value) / 100;

function CategoryIcon({family}:{family:ExplorerFamily}) {
    return <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
        {family === 'parity' ? <><path d='M12 3v17M5 21h14M4 7h16M7 7l-4 7h8L7 7Zm10 0-4 7h8l-4-7Z'/><path d='M3 14a4 4 0 0 0 8 0m2 0a4 4 0 0 0 8 0'/></>
            : family === 'over-under' ? <path d='M8 20V4m-4 4 4-4 4 4m4-4v16m-4-4 4 4 4-4'/>
            : <><circle cx='12' cy='12' r='9'/><circle cx='12' cy='12' r='5'/><circle cx='12' cy='12' r='1'/></>}
    </svg>;
}
function AdvancedMetrics({row}:{row:Row}) {
    return <details className='ac-contract-details'>
        <summary>Advanced metrics</summary>
        <dl>
            <div><dt>Baseline</dt><dd>{pct(row.baseline)}</dd></div>
            <div><dt>Observed</dt><dd>{pct(row.observed)}</dd></div>
            <div><dt>Break-even</dt><dd>{pct(row.breakEven)}</dd></div>
            <div><dt>Risk-adjusted ROI</dt><dd>{pct(row.risk,true)}</dd></div>
            <div><dt>Model uncertainty</dt><dd>{row.uncertainty === null ? '—' : '± ' + pct(row.uncertainty)}</dd></div>
            <div><dt>Sample</dt><dd>{row.sampleSize ? row.sampleSize.toLocaleString() : '—'}</dd></div>
            {row.quote && <><div><dt>Quoted cost</dt><dd>{row.quote.ask.toFixed(2)} {row.quote.currency}</dd></div>
                <div><dt>Quoted payout</dt><dd>{row.quote.payout.toFixed(2)} {row.quote.currency}</dd></div>
                <div><dt>Quote time</dt><dd>{new Date(row.quote.at).toLocaleTimeString()}</dd></div></>}
        </dl>
    </details>;
}
export default function ContractExplorer({ family,onFamilyChange,intelligence,symbol,locked,readOnly,onConfigure }:Props) {
    const [sort,setSort]=useState('roi'),[minProbability,setMinProbability]=useState(''),[minRoi,setMinRoi]=useState('');
    const [positiveOnly,setPositiveOnly]=useState(false),[direction,setDirection]=useState(''),[view,setView]=useState<'cards'|'table'>('cards');
    const rows:Row[]=useMemo(()=>filterExplorerRows(intelligence.rows,{sort,minProbability:optionalFraction(minProbability),minRoi:optionalFraction(minRoi),positiveOnly,direction}),[intelligence.rows,sort,minProbability,minRoi,positiveOnly,direction]);
    const directions=family==='parity'?['Even','Odd']:family==='over-under'?['Over','Under']:['Matches','Differs'];
    const clear=()=>{setMinProbability('');setMinRoi('');setPositiveOnly(false);setDirection('');};
    const configure=(row:Row)=>{
        if(readOnly||locked||family==='parity'||row.barrier===null)return;
        const selection:ExplorerTransfer={family,key:row.key,barrier:row.barrier,symbol};
        if(validExplorerTransfer(selection,family,symbol))onConfigure(selection);
    };
    const action=(row:Row)=>family==='parity'
        ? <span className='ac-analysis-only'>Analysis only</span>
        : !readOnly && <button type='button' className='ac-button ac-button--primary ac-configure-contract' disabled={locked||!symbol} onClick={()=>configure(row)}>Configure in Auto Trader <span aria-hidden='true'>→</span></button>;
    return <section className='ac-card ac-explorer' aria-labelledby='ac-explorer-title'>
        <header className='ac-explorer-header'>
            <div><h3 id='ac-explorer-title'>Explore contracts</h3><p>Compare estimated probabilities, payouts and potential returns.</p></div>
            <div className='ac-explorer-categories' role='group' aria-label='Contract category'>
                {families.map(item=><button key={item.key} type='button' className={'ac-pill ac-category ac-category--'+item.tone}
                    aria-pressed={family===item.key} onClick={()=>{setDirection('');onFamilyChange(item.key);}}>
                    <CategoryIcon family={item.key}/>{item.label}
                </button>)}
            </div>
        </header>
        <div className='ac-explorer-filters ac-inset'>
            <label><span>Sort by</span><select value={sort} onChange={e=>setSort(e.target.value)}>
                <option value='roi'>Estimated ROI</option><option value='probability'>Est. probability</option><option value='payout'>Payout multiplier</option>
            </select></label>
            <label><span>Min probability</span><select value={minProbability} onChange={e=>setMinProbability(e.target.value)}>
                <option value=''>Any</option><option value='25'>25%+</option><option value='50'>50%+</option><option value='60'>60%+</option><option value='75'>75%+</option><option value='90'>90%+</option>
            </select></label>
            <label><span>Min ROI</span><select value={minRoi} onChange={e=>setMinRoi(e.target.value)}>
                <option value=''>Any</option><option value='-10'>−10%+</option><option value='-5'>−5%+</option><option value='0'>0%+</option><option value='5'>5%+</option><option value='10'>10%+</option>
            </select></label>
            <label><span>Contract</span><select value={direction} onChange={e=>setDirection(e.target.value)}>
                <option value=''>All</option>{directions.map(side=><option key={side} value={side}>{side}</option>)}
            </select></label>
            <label className='ac-positive-filter'><input type='checkbox' checked={positiveOnly} onChange={e=>setPositiveOnly(e.target.checked)}/>Positive ROI only</label>
            <div className='ac-view-switch ac-pill' role='group' aria-label='Results layout'>
                <button type='button' aria-pressed={view==='cards'} onClick={()=>setView('cards')}>Cards</button>
                <button type='button' aria-pressed={view==='table'} onClick={()=>setView('table')}>Table</button>
            </div>
        </div>
        <div className='ac-explorer-freshness'>
            <div><span>{intelligence.quotedCount}/{intelligence.rows.length} fresh payouts</span>{intelligence.simulated&&<strong>SIMULATED</strong>}
                {intelligence.currency&&<span>Reference stake: {intelligence.stake} {intelligence.currency} · 1 tick</span>}
                {intelligence.oldestQuoteAt!==null&&<span>Oldest quote: {new Date(intelligence.oldestQuoteAt).toLocaleTimeString()}</span>}
                <small role='status'>{readOnly?'Payouts unavailable in read-only mode.':intelligence.status}</small>
            </div>
            {!readOnly&&<button type='button' className='ac-button ac-refresh-quotes' disabled={locked||!intelligence.currency||!symbol} onClick={intelligence.refresh}>Refresh payouts</button>}
        </div>
        {rows.length===0?<div className='ac-explorer-empty'><CategoryIcon family={family}/><h4>No contracts match these filters</h4><p>Try a different probability or ROI threshold. Missing payouts cannot pass an ROI filter.</p><button type='button' className='ac-button' onClick={clear}>Clear filters</button></div>
            :view==='cards'?<div className='ac-contract-grid'>
                {rows.map(row=><article key={row.key} className='ac-card ac-contract-card'>
                    <header><h4>{name(row)}</h4><span className='ac-roi-badge' data-tone={tone(row.roi)}>{pct(row.roi,true)} ROI</span></header>
                    <div className='ac-contract-prob'><div><span>Est. probability</span><strong>{pct(row.probability)}</strong></div>
                        <div className='ac-prob-track' role='img' aria-label={'Estimated probability '+pct(row.probability)}>{row.probability!==null&&<span style={{width:Math.max(0,Math.min(100,row.probability*100))+'%'}}/>}</div></div>
                    <div className='ac-contract-payout'><div><span>Payout multiplier</span><strong>{multiplier(row.multiplier)}</strong></div>
                        <div><span>Status</span><strong className='ac-quote-state' data-quoted={!!row.quote}>{row.availability}</strong></div></div>
                    <AdvancedMetrics row={row}/>
                    {action(row)}
                </article>)}
            </div>:<div className='ac-contract-table-wrap' tabIndex={0} role='region' aria-label='Contract comparison table'>
                <table className='ac-contract-table'><thead><tr><th scope='col'>Contract</th><th scope='col'>Est. probability</th><th scope='col'>Payout</th><th scope='col'>Est. ROI</th><th scope='col'>Status</th><th scope='col'>Details</th><th scope='col'>Action</th></tr></thead>
                    <tbody>{rows.map(row=><tr key={row.key}><th scope='row'>{name(row)}</th><td>{pct(row.probability)}</td><td>{multiplier(row.multiplier)}</td><td><span className='ac-roi-badge' data-tone={tone(row.roi)}>{pct(row.roi,true)}</span></td><td>{row.availability}</td><td><AdvancedMetrics row={row}/></td><td>{action(row)}</td></tr>)}</tbody>
                </table>
            </div>}
        <footer className='ac-explorer-footer'><span>Observed frequencies and uncalibrated estimates do not guarantee future results. Payouts are indicative, not execution quotes.</span><strong>Showing {rows.length} of {intelligence.rows.length} contracts</strong></footer>
    </section>;
}
