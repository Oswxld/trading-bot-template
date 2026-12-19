import {ConfigurationCard} from './configuration-card';
import {riskLimitsSummary,trailingStatus} from './risk-limits-model.mjs';

export default function RiskLimitsCard({config,state,currency,money,disabled,onChange}){
    const field=(key,label,{min=.00000001,max,step='any',optional=false,wide=false,integer=false}={})=>
        <label className={wide?'custom-trader__wide':undefined}>
            <span>{label}{optional&&<small className="ct-risk-optional">Optional</small>}</span>
            <input type="number" inputMode={integer?'numeric':'decimal'} min={min} max={max} step={step}
                placeholder={optional?'Not set':undefined} value={config[key]} onChange={event=>onChange(key,event.target.value)}/>
        </label>;
    const trail=trailingStatus(config,state,disabled);
    return <ConfigurationCard kind="risk" title="Risk Limits" description={riskLimitsSummary(config,money)}>
        <fieldset className="ct-risk-fields" disabled={disabled} aria-label="Risk limits">
            {field('take','Take profit ('+currency+')',{optional:true})}
            {field('loss','Stop loss ('+currency+')',{optional:true})}
            {field('maxStake','Maximum stake ('+currency+')',{optional:true})}
            {field('limit','Maximum trades',{min:1,max:2000,step:1,integer:true})}
            {field('minutes','Session time limit (minutes)',{min:1/60,max:35791,optional:true,wide:true})}
            <div className="ct-risk-trailing custom-trader__wide">
                <div className="ct-risk-trailing-heading"><div><strong>Trailing profit stop</strong><small>Stop after a configured drop from peak profit.</small></div>
                    <button type="button" role="switch" aria-label="Enable trailing profit stop" aria-checked={config.trailing} disabled={disabled}
                        className="ct-config-switch ct-risk-switch" onClick={()=>{if(!disabled)onChange('trailing',!config.trailing);}}><span aria-hidden="true"/></button>
                </div>
                {config.trailing&&<div className="ct-risk-trailing-fields">
                    {field('activation','Activation profit ('+currency+')')}
                    {field('drop','Allowed drop ('+currency+')')}
                    {trail&&<p className="ct-risk-trailing-status custom-trader__wide" role="status">{trail.active?'Active · stop threshold '+money(trail.threshold):'Awaiting activation profit'}</p>}
                </div>}
            </div>
            <p className="ct-risk-note custom-trader__wide">Session time includes setup and pauses. Stopping conditions prevent further orders when triggered. Already open or pending contracts may still settle, so the final loss can exceed the configured stop loss, especially during concurrent execution.</p>
        </fieldset>
    </ConfigurationCard>;
}
