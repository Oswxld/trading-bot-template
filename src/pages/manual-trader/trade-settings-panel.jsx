import React from 'react';
import {actionAvailable,adjustedAmount,durationUnits,settingsError} from './trade-settings';

const presets=[1,2,3,5,10];
export default function TradeSettingsPanel({family,settings,onChange,currency}){
    const change=(key,value)=>onChange({...settings,[key]:value});
    const hasDigit=family.id==='matches'||family.id==='over';
    const error=settingsError(settings,family.id);
    return <div className="mt-trade-settings">
        {hasDigit&&<fieldset className="mt-setting-group">
            <legend>{family.id==='over'?'Barrier digit':'Digit prediction'}</legend>
            <div className="mt-digit-options">{Array.from({length:10},(_,n)=><button type="button" key={n} aria-label={'Select digit '+n} aria-pressed={settings.digit===n} onClick={()=>change('digit',n)}>{n}</button>)}</div>
            {family.id==='over'&&<small>Over / Under excludes the selected digit.{!actionAvailable(family.id,'Under',settings.digit)?' Under 0 is unavailable.':!actionAvailable(family.id,'Over',settings.digit)?' Over 9 is unavailable.':''}</small>}
        </fieldset>}
        <fieldset className="mt-setting-group">
            <legend>Duration</legend>
            <div className="mt-duration-input">
                <input type="number" min="1" step="1" inputMode="numeric" aria-label="Duration value" value={settings.duration} onChange={e=>change('duration',e.target.value)}/>
                <select aria-label="Duration unit" value={settings.unit} onChange={e=>onChange({...settings,unit:e.target.value,duration:'1'})}>
                    {durationUnits(family.id).map(unit=><option key={unit} value={unit}>{unit==='t'?'Ticks':'Minutes'}</option>)}
                </select>
            </div>
            {settings.unit==='t'&&<div className="mt-duration-presets">{presets.map(n=><button key={n} type="button" aria-label={n+' tick duration'} aria-pressed={Number(settings.duration)===n} onClick={()=>change('duration',String(n))}>{n}</button>)}</div>}
        </fieldset>
        <fieldset className="mt-setting-group">
            <legend>Amount</legend>
            <div className="mt-basis"><button type="button" aria-pressed="true">Stake</button><button type="button" disabled title="Payout basis requires verified quote support">Payout</button></div>
            <div className="mt-amount-input">
                <button type="button" aria-label="Decrease stake" onClick={()=>change('amount',adjustedAmount(settings.amount,-.1))}>−</button>
                <input type="number" min=".01" step="any" inputMode="decimal" aria-label="Stake amount" value={settings.amount} onChange={e=>change('amount',e.target.value)}/>
                <span>{currency||'—'}</span>
                <button type="button" aria-label="Increase stake" onClick={()=>change('amount',adjustedAmount(settings.amount,.1))}>+</button>
            </div>
        </fieldset>
        <div className="mt-payout-preview"><span>Potential payout</span><strong>—</strong><small>Live quote unavailable</small></div>
        {error&&<p className="mt-setting-error" role="alert">{error}</p>}
    </div>;
}
