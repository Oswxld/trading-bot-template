import {SINGLE_BATCH_LIMIT} from './bulk-config';
import {setupContractOptions,setupPrediction} from './bulk-setup-model.mjs';

const icons={
    DIGITMATCH:<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></>,
    DIGITDIFF:<><circle cx="12" cy="12" r="9"/><path d="m6 6 12 12"/></>,
    DIGITOVER:<path d="M12 20V4m-6 6 6-6 6 6"/>,
    DIGITUNDER:<path d="M12 4v16m-6-6 6 6 6-6"/>,
    DIGITEVEN:<><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M9 9a3 3 0 0 1 6 0c0 3-6 3-6 6h6"/></>,
    DIGITODD:<><rect x="3" y="3" width="18" height="18" rx="5"/><path d="m9 9 3-3v12m-3 0h6"/></>,
    CALL:<path d="m3 17 6-6 4 4 8-9m-6 0h6v6"/>,
    PUT:<path d="m3 7 6 6 4-4 8 9m-6 0h6v-6"/>,
};
export default function BulkTradeSetup({config,markets,availableContracts,marketError,currency,disabled,onChange}){
    const choices=setupContractOptions(availableContracts),prediction=setupPrediction(config.tradeType,config.prediction);
    const selected=choices.find(c=>c.type===config.tradeType);
    return <section className='bt-trade-setup bt-clay-card' aria-label='Trade setup'>
        <header><span className='bt-setup-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round'><path d='M4 7h16M4 12h16M4 17h16'/><circle cx='8' cy='7' r='2' fill='currentColor'/><circle cx='16' cy='12' r='2' fill='currentColor'/><circle cx='10' cy='17' r='2' fill='currentColor'/></svg></span><h2>Trade Setup</h2></header>
        <fieldset disabled={disabled} aria-label='Batch configuration'>
            <label className='bulk-trader__market-control'>Volatility market
                <select aria-label='Volatility market' value={config.market} disabled={disabled} onChange={e=>onChange('market',e.target.value)}>
                    {!markets.some(item=>item.value===config.market)&&<option value={config.market}>{config.market}</option>}
                    {markets.map(item=><option key={item.value} value={item.value} disabled={item.isOpen===false}>{item.label}{item.isOpen===false?' (closed)':''}</option>)}
                </select>
            </label>
            {marketError&&<p className='bulk-trader__market-error' role='status'>{marketError}</p>}
            <div className='bt-setup-section' role='group' aria-label='Contract type'>
                <span className='bt-setup-label'>Contract type</span>
                <div className='bt-setup-contracts'>
                    {choices.map(c=><button key={c.type} type='button' aria-label={'Select '+c.label} aria-pressed={config.tradeType===c.type} disabled={disabled||!c.available}
                        title={c.available?c.label:c.label+' unavailable on this market'}
                        onClick={()=>{if(!disabled&&c.available)onChange('tradeType',c.type);}}>
                        <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>{icons[c.type]}</svg><span>{c.label}</span>
                    </button>)}
                </div>
                {selected&&!selected.available&&<p className='bt-setup-invalid' role='status'>This contract is unavailable on the selected market. Choose another contract.</p>}
            </div>
            {prediction&&<div className='bt-setup-section' role='group' aria-label='Prediction digit (configuration only)'>
                <div className='bt-setup-label-row'><span className='bt-setup-label'>Prediction digit</span><small>{prediction.hint}</small></div>
                <div className='bt-setup-digits'>
                    {prediction.digits.map(d=><button key={d.digit} type='button' aria-label={'Select prediction digit '+d.digit} aria-pressed={d.selected} disabled={disabled||!d.available}
                        data-invalid={!d.available} onClick={()=>{if(!disabled&&d.available)onChange('prediction',String(d.digit));}}>{d.digit}</button>)}
                </div>
                {!prediction.valid&&<p className='bt-setup-invalid' role='status'>Select a valid prediction digit before executing.</p>}
                <small className='bt-setup-help'>Selection only — no order is placed.</small>
            </div>}
            <div className='bt-setup-inputs'>
                <label>Stake ({currency})<input aria-label='Stake per execution' type='number' inputMode='decimal' min='0.01' step='0.01' value={config.stake} disabled={disabled} onChange={e=>onChange('stake',e.target.value)}/></label>
                <label>Runs (1–{SINGLE_BATCH_LIMIT})<input aria-label='Number of runs at once' type='number' inputMode='numeric' min='1' max={SINGLE_BATCH_LIMIT} step='1' value={config.quantity} disabled={disabled} onChange={e=>onChange('quantity',e.target.value)}/></label>
                <label>Ticks (1–10)<input aria-label='Duration (ticks)' type='number' inputMode='numeric' min='1' max='10' step='1' disabled={disabled} value={config.duration} onChange={e=>onChange('duration',e.target.value)}/></label>
            </div>
        </fieldset>
    </section>;
}
