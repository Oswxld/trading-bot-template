import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import type { ReactNode } from 'react';
import QuantTradingActions from './quant-trading-actions';
import '../styles/recovery-settings.scss';
type AdvancedPreview={contract:string|null;probability:number|null;roi:number|null;detail:string;stake:string;status:string;strategy:string|null;attempt:string|null;cycleNet:string|null;trigger:string|null;lastExit:string|null;sizingLabel:string;stakeLabel:string;outstanding:boolean;stopped:boolean};
type Props = {
    contract:string; marketName:string; stake:string; currency:string; probability?:number|null; roi?:number|null;
    state:string; detail?:string; simulated?:boolean; readOnly?:boolean; startLabel?:string;
    canStart:boolean; startBlockedReason?:string; canStop:boolean; canRerun:boolean; canReset:boolean;
    onStart:()=>void; onStop:()=>void; onRerun:()=>void; onReset:()=>void;
    workspaceVisible?:boolean; onShowReports?:()=>void; advanced?:AdvancedPreview|null;
};
const pct=(v?:number|null,signed=false)=>typeof v!=='number'||!Number.isFinite(v)?'—':(signed&&v>0?'+':'')+(v*100).toFixed(1)+'%';
export function NextTradeCommand({contract,marketName,stake,currency,probability,roi,state,detail,simulated,readOnly,startLabel='Start Auto Trader',canStart,startBlockedReason,canStop,canRerun,canReset,onStart,onStop,onRerun,onReset,workspaceVisible=true,onShowReports,advanced}:Props){
    const shownStake=advanced?advanced.stake:stake;
    const amount=Number(shownStake);
    const override=!!advanced?.contract;
    const shownProbability=override?advanced?.probability:probability,shownRoi=override?advanced?.roi:roi;
    const attemptStart=()=>{if(canStart)onStart();else if(startBlockedReason)notifyTradingExecutionError('Analysis Auto Trader',startBlockedReason);};
    return <section className='ac-card ac-trade-command' aria-label='Next trade preview'>
        <header className='ac-command-heading'><div><span className='ac-command-icon ac-pill'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinejoin='round' aria-hidden='true'><path d='m13 2-9 12h7l-1 8 10-12h-7l1-8Z'/></svg></span><h3>Next Trade Preview</h3></div><span className='ac-command-badge ac-pill'>{state}</span></header>
        {simulated&&<strong className='ac-command-simulated'>SIMULATED · No real funds</strong>}
        <div className='ac-command-contract'><div><strong>{advanced?.contract||contract}</strong><small>{marketName||'Select a market'} · 1 tick</small></div><div><strong>{shownStake.trim()!==''&&Number.isFinite(amount)&&amount>0?amount.toFixed(2):'—'} {currency}</strong><small>{advanced?.stakeLabel||'Stake / contract'}</small></div></div>
        <div className='ac-command-estimates'><div className='ac-inset'><span>Est. probability</span><strong>{pct(shownProbability)}</strong></div><div className='ac-inset'><span>Est. ROI</span><strong data-financial-tone={typeof shownRoi==='number'&&Number.isFinite(shownRoi)&&shownRoi!==0?shownRoi>0?'positive':'negative':'neutral'}>{pct(shownRoi,true)}</strong></div></div>
        {advanced&&<div className='ac-advanced-preview' aria-label='Recovery and stake status'><div className='ac-advanced-heading'><strong>{advanced.status}</strong>{advanced.attempt&&<span>Attempt {advanced.attempt}</span>}</div><div className='ac-advanced-metrics'>{advanced.strategy&&<div><small>Recovery strategy</small><strong>{advanced.strategy}</strong></div>}{advanced.cycleNet&&<div><small>Recovery cycle P/L</small><strong>{advanced.cycleNet}</strong></div>}{advanced.trigger&&<div><small>Activation threshold</small><strong>{advanced.trigger}</strong></div>}<div><small>Stake sizing</small><strong>{advanced.sizingLabel}</strong></div></div>{advanced.lastExit&&<small>Last exit: {advanced.lastExit}</small>}</div>}
        {(advanced?.detail||detail)&&<p className='ac-command-detail'>{advanced?.detail||detail}</p>}<small>Historical estimates are not guarantees. Execution requires fresh broker checks.</small>
        {!readOnly&&<div className='ac-command-actions ac-desktop-command-actions'><button type='button' className='ac-button ac-button--primary ac-command-start' disabled={!canStart&&!startBlockedReason} aria-disabled={!canStart} onClick={attemptStart}><span aria-hidden='true'>▶</span> {startLabel}</button><button type='button' className='ac-button ac-button--stop' disabled={!canStop} onClick={onStop}>Stop</button><button type='button' className='ac-button' disabled={!canRerun} onClick={onRerun}>Rerun</button><button type='button' className='ac-button' disabled={!canReset} onClick={onReset}>Reset settings</button></div>}
        {!readOnly&&<QuantTradingActions visible={workspaceVisible} mobileOnly>
            <div className='ac-mobile-dock-content'>
                <button type='button' className='ac-mobile-reports-button' onClick={onShowReports}><span>Show reports</span><small>Summary · Trades · Journal ↗</small></button>
                <div className='ac-mobile-command-row'><button type='button' className='ac-mobile-start' disabled={!canStart&&!startBlockedReason} aria-disabled={!canStart} onClick={attemptStart}>▶ {startLabel}</button><button type='button' className='ac-mobile-stop' disabled={!canStop} onClick={onStop}>Stop</button><button type='button' disabled={!canReset} onClick={onReset}>Reset</button></div>
                {canRerun&&<button type='button' className='ac-mobile-rerun' onClick={onRerun}>↻ Rerun previous session</button>}
            </div>
        </QuantTradingActions>}
    </section>;
}
export function TradeSetupCard({marketSetup,children}:{marketSetup?:ReactNode;children:ReactNode}){
    return <section className='ac-card ac-trade-setup' aria-label='Trade setup'><h3>Trade setup</h3>{marketSetup}<div className='digit-analyzer__auto-form ac-setup-fields'>{children}</div></section>;
}
