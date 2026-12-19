import {contracts,needsDigit} from './rules.mjs';
import {CONTRACT_ORDER,setupDigitAllowed} from './trade-setup-model.mjs';
import {recoverySummary} from './recovery-config-model.mjs';
import {ConfigurationCard} from './configuration-card';

export default function RecoveryStrategyCard({config,disabled,onChange}){
    const hasDigit=needsDigit(config.recoveryType);
    const digitAllowed=setupDigitAllowed(config.recoveryType,config.recoveryDigit);
    const select=(key,label,options)=><label className="custom-trader__wide">{label}<select value={config[key]} onChange={event=>onChange(key,event.target.value)}>
        {Object.entries(options).map(([value,title])=><option key={value} value={value}>{title}</option>)}
    </select></label>;
    return <ConfigurationCard kind="recovery" title="Recovery Strategy" description={recoverySummary(config)}
        toggle={{checked:config.recovery,disabled,onChange:enabled=>onChange('recovery',enabled)}}>
        <fieldset className="ct-recovery-fields" disabled={disabled} aria-label="Recovery strategy settings">
            {config.recovery&&<>
                {select('recoveryType','Recovery contract',Object.fromEntries(CONTRACT_ORDER.map(type=>[type,contracts[type]])))}
                {hasDigit&&<label>Recovery digit<select value={digitAllowed?config.recoveryDigit:''} onChange={event=>onChange('recoveryDigit',event.target.value)}>
                    {!digitAllowed&&<option value="" disabled>Choose digit</option>}
                    {Array.from({length:10},(_,digit)=><option key={digit} value={String(digit)} disabled={!setupDigitAllowed(config.recoveryType,digit)}>{digit}</option>)}
                </select></label>}
                <label>Maximum attempts<input type="number" inputMode="numeric" min="1" max="2000" step="1"
                    value={config.attempts} onChange={event=>onChange('attempts',event.target.value)}/></label>
                {config.method==='martingale'&&<label className="custom-trader__wide">Recovery multiplier (optional)<input type="number" inputMode="decimal" min="1.00000001" step="any" placeholder={'Use normal multiplier: '+config.multiplier}
                    value={config.recoveryMultiplier} onChange={event=>onChange('recoveryMultiplier',event.target.value)}/></label>}
                {select('exit','Recovery exit condition',{win:'After one win',recovered:'After recovering cycle losses'})}
                {select('recoveryLimit','When maximum attempts reached',{stop:'Stop run',pause:'Pause run',reset:'Reset to starting settings'})}
                {!digitAllowed&&hasDigit&&<p className="ct-setup-invalid" role="status">Choose a valid recovery digit before starting.</p>}
                <p className="ct-config-note">{config.recoveryLimit==='pause'?'Pauses new purchases; resuming restarts the affected sequence at base stake.':config.recoveryLimit==='reset'?'Restarts the affected strategy sequence at base stake without resetting session results.':'Stops new purchases; already open contracts may still settle.'}</p>
            </>}
            <div className="ct-recovery-flow custom-trader__wide" aria-label="Recovery sequence">
                <span>Normal trade</span><span aria-hidden="true">→</span><span>Loss</span><span aria-hidden="true">→</span><span>Recovery trade</span><span aria-hidden="true">→</span><span>Recovery exit</span><span aria-hidden="true">→</span><span>Normal trading</span>
            </div>
            <p className="ct-recovery-note">Recovery temporarily overrides the normal contract sequence. It does not guarantee that losses will be recovered.</p>
            {config.concurrent&&config.recovery&&<p className="ct-config-note">Each concurrent slot has its own recovery sequence and attempt limit.</p>}
        </fieldset>
    </ConfigurationCard>;
}
