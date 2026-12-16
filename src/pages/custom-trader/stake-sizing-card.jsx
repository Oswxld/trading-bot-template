import {useId} from 'react';
import {STAKE_METHODS,stakeParameter,stakeSizingSummary} from './stake-sizing-model.mjs';
import {ConfigurationCard} from './configuration-card';

export default function StakeSizingCard({config,currency,money,disabled,onChange}){
    const group=useId(),param=stakeParameter(config.method);
    return <ConfigurationCard kind="sizing" title="Stake Sizing" description={stakeSizingSummary(config,money)}>
        <fieldset disabled={disabled} aria-label="Stake sizing settings">
            <div className="ct-sizing-options" role="radiogroup" aria-label="Stake sizing strategy">
                {STAKE_METHODS.map(method=><label key={method.key} className="ct-sizing-option" data-selected={config.method===method.key}>
                    <input type="radio" name={group} value={method.key} checked={config.method===method.key} disabled={disabled}
                        onChange={()=>{if(!disabled)onChange('method',method.key);}}/>
                    <span><strong>{method.label}</strong><small>{method.description}</small></span>
                </label>)}
            </div>
            {param==='multiplier'&&<label>Stake multiplier<input type="number" inputMode="decimal" step="any" min="1.00000001"
                value={config.multiplier} onChange={event=>onChange('multiplier',event.target.value)}/></label>}
            {param==='step'&&<label>Stake step ({currency})<input type="number" inputMode="decimal" step="any" min="0.00000001"
                value={config.step} onChange={event=>onChange('step',event.target.value)}/></label>}
            {param===null&&<p className="ct-config-note">Set the starting stake in Trade Setup.</p>}
            {param!==null&&<p className="ct-sizing-warning"><strong>Progressive staking risk</strong><span>Stake increases can grow exposure during streaks. These rules do not improve the underlying odds or guarantee recovery. Existing risk limits still apply.</span></p>}
        </fieldset>
    </ConfigurationCard>;
}
