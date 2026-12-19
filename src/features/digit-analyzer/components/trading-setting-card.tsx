import { useId, useRef } from 'react';
import type { ReactNode } from 'react';

type Kind='strategy'|'execution'|'bulk'|'risk'|'recovery'|'sizing';
const titles:Record<Kind,string>={strategy:'Strategy',execution:'Execution',bulk:'Bulk trading',risk:'Risk limits',recovery:'Recovery Strategy',sizing:'Stake Sizing'};
const icons:Record<Kind,ReactNode>={
    strategy:<><path d='M12 18v-3m-3 6h6M8 15c-2-1.6-3-3.2-3-5a7 7 0 1 1 14 0c0 1.8-1 3.4-3 5v2H8v-2Z'/><path d='m10 10 2 2 2-2'/></>,
    execution:<><path d='M3 18a9 9 0 1 1 18 0H3Z'/><path d='m12 15 4-5M6 14h1m5-7v1m5 6h1'/></>,
    bulk:<><path d='m3 8 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 18l9 5 9-5'/></>,
    recovery:<><path d='M20 7v5h-5M4 17v-5h5M5 9a8 8 0 0 1 13-4l2 3M19 15a8 8 0 0 1-13 4l-2-3'/></>,
    sizing:<><path d='M3 6h17a1 1 0 0 1 1 1v12H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM3 6l13-3v3M16 12h5v4h-5a2 2 0 0 1 0-4Z'/></>,
    risk:<><path d='m12 3 8 3v6c0 5-3 8-8 10-5-2-8-5-8-10V6l8-3Z'/><path d='m8 12 3 3 5-6'/></>,
};
export function TradingSettingCard({kind,summary,children,toggle}:{kind:Kind;summary?:string;children:ReactNode;toggle?:{checked:boolean;disabled:boolean;onChange:(checked:boolean)=>void}}){
    const details=useRef<HTMLDetailsElement>(null);
    const id=useId();
    return <div className={'ac-setting-card ac-setting-card--'+kind+(toggle?' ac-setting-card--toggle':'')}>
        <details ref={details} className='quant-settings-group ac-setting-details'>
            <summary><span className='ac-setting-icon ac-pill'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>{icons[kind]}</svg></span>
                <span className='ac-setting-caption'><strong>{titles[kind]}</strong>{summary&&<small>{summary}</small>}</span><span className='ac-setting-chevron' aria-hidden='true'>⌄</span></summary>
            <div className='ac-setting-content' id={id}>{children}</div>
        </details>
        {toggle&&<button type='button' className='ac-setting-switch' role='switch' aria-checked={toggle.checked} aria-label={kind==='bulk'?'Enable bulk trading':'Enable '+titles[kind]} aria-controls={id}
            disabled={toggle.disabled} onClick={()=>{if(toggle.disabled)return;const checked=!toggle.checked;toggle.onChange(checked);if(details.current)details.current.open=checked;}}><span aria-hidden='true'/></button>}
    </div>;
}
export const STRATEGY_DESCRIPTIONS:Record<string,string>={
    smart:'Ranks by conservative, risk-adjusted estimated return.',
    probability:'Prioritises estimated probability.',
    roi:'Prioritises estimated return.',
    balanced:'Considers estimated return, probability and risk.',
    manual:'Uses the selected contract and barrier.',
    observe:'View estimates without purchasing contracts.',
    'next-digit':'Uses observed next-digit transitions.',
    matches:'Uses the most frequent observed successor, or a manual digit.',
    differs:'Uses the least frequent observed successor, or a manual digit.',
    auto:'Compares the estimated ROI of two freshly quoted candidates.',
};
export function StrategyOptions({options,value,onChange,disabled}:{options:readonly (readonly [string,string])[];value:string;onChange:(value:string)=>void;disabled:boolean}){
    const id=useId();
    return <fieldset className='ac-strategy-options' disabled={disabled}><legend>Trading strategy</legend>
        {options.map(([key,label])=><label key={key} className='ac-strategy-option'><input type='radio' name={id} checked={value===key} value={key} onChange={()=>onChange(key)}/>
            <span><strong>{label}</strong><small>{STRATEGY_DESCRIPTIONS[key]}</small></span></label>)}
    </fieldset>;
}
export function ExecutionChoice({value,onChange,disabled}:{value:string;onChange:(value:'sequential'|'concurrent')=>void;disabled:boolean}){
    return <div className='ac-execution-choice'><span>Execution mode</span><div className='ac-inset' role='group' aria-label='Execution mode'>
        <button type='button' disabled={disabled} aria-pressed={value==='sequential'} onClick={()=>onChange('sequential')}>Sequential</button>
        <button type='button' disabled={disabled} aria-pressed={value==='concurrent'} onClick={()=>onChange('concurrent')}>Concurrent</button>
    </div></div>;
}
export function executionSummary(mode:string,cap:string,bulk=false){
    return mode==='sequential'&&!bulk?'Sequential · one contract at a time':mode==='sequential'?'Sequential batches · max '+cap+' open + pending':'Concurrent · max '+cap+' open + pending';
}
export function bulkSummary(enabled:boolean,size:string,execution:string,repetition:string,manual=false){
    return enabled?[size+' / batch',execution==='same-tick'?'Same-tick':'Continuous',manual?'Manual · one batch':repetition==='repeat'?'Until session limit':'One batch only'].join(' · '):'';
}
export function riskSummary({loss,target,streak,minimum,filter,custom,currency}:{loss:string;target?:string;streak:string;minimum?:string;filter?:string;custom?:string;currency:string}){
    const parts:string[]=[];
    const positive=(v?:string)=>v!==undefined&&v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>0;
    const amount=(v:string)=>Number(v).toFixed(2)+(currency?' '+currency:'');
    if(positive(loss))parts.push('SL '+amount(loss));else parts.push('Check stop loss');
    if(positive(target))parts.push('TP '+amount(target!));
    if(positive(streak))parts.push(streak+' consecutive losses');
    if(positive(minimum))parts.push('Min prob '+minimum+'%');
    if(filter==='positive')parts.push('Positive ROI');
    if(filter==='conservative')parts.push('Conservative ROI');
    if(filter==='custom')parts.push('Min ROI '+(custom||'0')+'%');
    return parts.join(' · ');
}
