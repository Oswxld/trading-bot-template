import {TradingSettingCard} from './trading-setting-card';
import {SIZING_METHODS,MAX_SIZING_SEQUENCE,defaultStakeSizing,validateStakeSizing} from '../services/stake-sizing';
import type {StakeSizingConfig} from '../services/stake-sizing';
import '../styles/recovery-settings.scss';
export default function StakeSizingSettings({value:c,onChange,locked,recoveryEnabled,executionReady=false}:{value:StakeSizingConfig;onChange:(c:StakeSizingConfig)=>void;locked:boolean;recoveryEnabled:boolean;executionReady?:boolean}){
 const update=(patch:Partial<StakeSizingConfig>)=>{if(!locked)onChange({...c,...patch});};
 const title=SIZING_METHODS.find(([key])=>key===c.method)?.[1]||'Check settings';
 const errors=validateStakeSizing(c,recoveryEnabled);
 return <TradingSettingCard kind='sizing' summary={title+(c.method==='fixed'?' · Trade Setup stake':' · Max '+c.maxStake)}>
  <div className='ac-recovery-editor ac-sizing-editor'>
   <p className='ac-recovery-note'>{executionReady?'Variable sizing currently requires sequential single-contract execution on USD accounts. Fixed Stake preserves current behaviour.':'Configuration preview only for this trading category. Select Fixed Stake before starting until integration is complete.'}</p>
   <fieldset disabled={locked}><legend>Stake sizing method</legend>
    {SIZING_METHODS.map(([key,label,description])=><label className='ac-recovery-check' key={key}><input type='radio' name='analysis-stake-sizing' checked={c.method===key} onChange={()=>update({method:key,...(key==='percentage'?{reset:'win' as const}:{})})}/><span>{label}<small>{description}</small></span></label>)}
   </fieldset>
   {c.method!=='fixed'&&<>
    <p className='ac-recovery-note'>Base stake comes from Trade Setup. Amounts are in the selected account currency.</p>
    {c.method==='multiplier'&&<label>Loss multiplier<input type='number' min='1' max='3' step='.1' value={c.multiplier} disabled={locked} onChange={e=>update({multiplier:e.target.value})}/></label>}
    {c.method==='increment'&&<label>Increment after loss<input type='number' min='.01' max='1000' step='.01' value={c.increment} disabled={locked} onChange={e=>update({increment:e.target.value})}/></label>}
    {c.method==='percentage'&&<label>Available balance percentage<input type='number' min='.01' max='100' step='.01' value={c.percentage} disabled={locked} onChange={e=>update({percentage:e.target.value})}/></label>}
    {c.method==='sequence'&&<>
     <p className='ac-recovery-note'>First amount applies to the first trade. A verified loss advances to the next amount. When the sequence ends, stop; do not loop automatically.</p>
     {c.sequence.map((amount,index)=><div className='ac-sizing-step' key={index}><label>Stake {index+1}<input type='number' min='.01' max='1000' step='.01' value={amount} disabled={locked} onChange={e=>update({sequence:c.sequence.map((v,i)=>i===index?e.target.value:v)})}/></label><button type='button' aria-label={'Remove stake '+(index+1)} disabled={locked||c.sequence.length===1} onClick={()=>update({sequence:c.sequence.filter((_,i)=>i!==index)})}>×</button></div>)}
     <button className='ac-recovery-add' type='button' disabled={locked||c.sequence.length>=MAX_SIZING_SEQUENCE} onClick={()=>update({sequence:[...c.sequence,'']})}>+ Add stake amount</button>
    </>}
    <label>Maximum stake per contract<input type='number' min='.01' max='1000' step='.01' value={c.maxStake} disabled={locked} onChange={e=>update({maxStake:e.target.value})}/></label>
    {c.method!=='percentage'&&<label>Reset progression after<select disabled={locked} value={c.reset} onChange={e=>update({reset:e.target.value as StakeSizingConfig['reset']})}><option value='win'>First winning trade</option><option value='recovery-exit' disabled={!recoveryEnabled}>Recovery cycle ends successfully</option></select></label>}
    <p className='ac-recovery-note'>A calculated stake above the ceiling, available balance or remaining stop-loss budget is blocked. Increasing stakes after losses does not guarantee recovery and can accelerate losses.</p>
    {errors.length>0&&<p role='alert' className='ac-recovery-error'>{errors.join(' ')}</p>}
   </>}
   <button type='button' className='ac-recovery-add' disabled={locked} onClick={()=>onChange(defaultStakeSizing())}>Reset stake sizing</button>
  </div>
 </TradingSettingCard>;
}
