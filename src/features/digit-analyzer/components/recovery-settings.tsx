import {TradingSettingCard,STRATEGY_DESCRIPTIONS} from './trading-setting-card';
import {FAMILIES,STRATEGIES,CONTRACTS,MAX_ATTEMPTS,MAX_SEQUENCE,defaultRecoveryConfig,defaultContract,familyOf,validDigit,contractLabel,moveStep,validateRecoveryConfig} from '../services/recovery-config';
import type {RecoveryConfig,RecoveryContract,Family,Strategy,ContractType} from '../services/recovery-config';
import '../styles/recovery-settings.scss';

function ContractEditor({value,onChange,locked}:{value:RecoveryContract;onChange:(value:RecoveryContract)=>void;locked:boolean}){
 const family=familyOf(value.type);
 return <div className='ac-recovery-contract'>
  <label>Contract family<select disabled={locked} value={family} onChange={e=>onChange(defaultContract(CONTRACTS[e.target.value as Family][0][0]))}>{FAMILIES.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  <label>Contract<select disabled={locked} value={value.type} onChange={e=>onChange(defaultContract(e.target.value as ContractType))}>{CONTRACTS[family].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  {family!=='parity'&&<div className='ac-recovery-digit-group'><span>Digit / barrier</span><div className='ac-recovery-digits' role='group' aria-label='Recovery digit'>{Array.from({length:10},(_,digit)=><button type='button' key={digit} disabled={locked||!validDigit(value.type,digit)} aria-pressed={value.digit===digit} onClick={()=>onChange({...value,digit})}>{digit}</button>)}</div></div>}
 </div>;
}
export default function RecoverySettings({value:c,onChange,locked,executionReady=false,matchesMode=false}:{value:RecoveryConfig;onChange:(value:RecoveryConfig)=>void;locked:boolean;executionReady?:boolean;matchesMode?:boolean}){
 const update=(patch:Partial<RecoveryConfig>)=>{if(!locked)onChange({...c,...patch});};
 const specific=c.selection==='specific'&&c.method!=='strategy',errors=validateRecoveryConfig(c);
 const summary=!c.enabled?'Off':specific?(c.pattern==='fixed'?contractLabel(c.fixed):c.sequence.length+' ordered contracts')+' · after '+c.afterLosses+' loss(es)':'After '+c.afterLosses+' loss(es) · '+c.maxAttempts+' max attempts';
 return <TradingSettingCard kind='recovery' summary={summary} toggle={{checked:c.enabled,disabled:locked,onChange:enabled=>update({enabled})}}>
  <div className='ac-recovery-editor'>
   <p className='ac-recovery-note'>{executionReady?'Recovery currently requires sequential single-contract execution. Existing risk limits and filters still apply.':'Configuration preview only for this trading category. Recovery-enabled runs are blocked until its execution integration is complete.'}</p>
   {c.enabled&&matchesMode&&executionReady&&<p className='ac-recovery-note'>Matches/Differs recovery uses conservative positive risk-adjusted ROI on real accounts and no ROI minimum on demo accounts. Original next-digit behaviour resumes outside recovery.</p>}
   {!c.enabled?<p className='ac-recovery-note'>Enable to configure a loss-response plan.</p>:<>
    <div className='ac-recovery-pair'><label>Activate after consecutive losses<input type='number' min='1' max='20' step='1' value={c.afterLosses} disabled={locked} onChange={e=>update({afterLosses:Number(e.target.value)})}/></label><label>Maximum recovery attempts<input type='number' min='1' max={MAX_ATTEMPTS} step='1' value={c.maxAttempts} disabled={locked} onChange={e=>update({maxAttempts:Number(e.target.value)})}/></label></div>
    <label>Recovery method<select value={c.method} disabled={locked} onChange={e=>{const method=e.target.value as RecoveryConfig['method'];update({method,specificStrategy:method==='strategy'&&c.specificStrategy==='manual'?'smart':c.specificStrategy});}}><option value='strategy'>Switch analysis strategy</option><option value='contract'>Switch contract family</option><option value='both'>Switch both</option></select></label>
    <label>Selection behaviour<select value={c.selection} disabled={locked} onChange={e=>update({selection:e.target.value as RecoveryConfig['selection']})}><option value='rotate'>Rotate selected options</option><option value='probability'>Highest estimated probability</option><option value='roi'>Highest estimated ROI</option><option value='smart'>Risk-adjusted candidate</option><option value='specific'>Use specific recovery strategy</option></select></label>
    {c.method!=='contract'&&(c.selection==='specific'?<label>Analysis strategy<select disabled={locked} value={c.specificStrategy} onChange={e=>update({specificStrategy:e.target.value as Strategy})}>{STRATEGIES.filter(([key])=>key!=='manual'||c.method==='both').map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>:c.selection==='rotate'?<fieldset disabled={locked}><legend>Recovery strategies</legend>{STRATEGIES.filter(([key])=>key!=='manual').map(([key,label])=><label key={key} className='ac-recovery-check'><input type='checkbox' checked={c.strategies.includes(key)} onChange={e=>update({strategies:e.target.checked?[...c.strategies,key]:c.strategies.filter(v=>v!==key)})}/><span>{label}<small>{STRATEGY_DESCRIPTIONS[key]}</small></span></label>)}</fieldset>:null)}
    {c.method!=='strategy'&&!specific&&<fieldset disabled={locked}><legend>Recovery contract families</legend>{FAMILIES.map(([key,label])=><label key={key} className='ac-recovery-check'><input type='checkbox' checked={c.families.includes(key)} onChange={e=>update({families:e.target.checked?[...c.families,key]:c.families.filter(v=>v!==key)})}/>{label}</label>)}</fieldset>}
    {specific&&<><label>Specific recovery behaviour<select disabled={locked} value={c.pattern} onChange={e=>update({pattern:e.target.value as RecoveryConfig['pattern']})}><option value='fixed'>Fixed recovery contract</option><option value='sequence'>Custom recovery sequence</option></select></label>
    {c.pattern==='fixed'?<ContractEditor value={c.fixed} locked={locked} onChange={fixed=>update({fixed})}/>:<>
     <p className='ac-recovery-note'>Ordered contracts. Stop when the sequence is exhausted or a recovery limit is reached.</p>
     {c.sequence.map((step,index)=><div className='ac-recovery-step' key={index}><div className='ac-recovery-step-header'><strong>Attempt {index+1} · {contractLabel(step)}</strong><div><button type='button' aria-label={'Move attempt '+(index+1)+' up'} disabled={locked||index===0} onClick={()=>update({sequence:moveStep(c.sequence,index,-1)})}>↑</button><button type='button' aria-label={'Move attempt '+(index+1)+' down'} disabled={locked||index===c.sequence.length-1} onClick={()=>update({sequence:moveStep(c.sequence,index,1)})}>↓</button><button type='button' aria-label={'Remove attempt '+(index+1)} disabled={locked||c.sequence.length===1} onClick={()=>update({sequence:c.sequence.filter((_,i)=>i!==index)})}>×</button></div></div><ContractEditor value={step} locked={locked} onChange={value=>update({sequence:c.sequence.map((item,i)=>i===index?value:item)})}/></div>)}
     <button type='button' className='ac-recovery-add' disabled={locked||c.sequence.length>=MAX_SEQUENCE} onClick={()=>update({sequence:[...c.sequence,defaultContract('DIGITUNDER')]})}>+ Add recovery contract</button>
    </>}</>}
    <label>Exit recovery when<select value={c.exit} disabled={locked} onChange={e=>update({exit:e.target.value as RecoveryConfig['exit']})}><option value='win'>First settled win</option><option value='net-recovered'>Recovery cycle losses are recovered</option></select></label>
    <p className='ac-recovery-note'>Return to the original strategy on recovery exit. Existing stop loss, balance and trade limits take priority. Changing contracts cannot guarantee a win.</p>
    {errors.length>0&&<p role='alert' className='ac-recovery-error'>{errors.join(' ')}</p>}
    <button type='button' className='ac-recovery-add' disabled={locked} onClick={()=>onChange(defaultRecoveryConfig())}>Reset recovery settings</button>
   </>}
  </div>
 </TradingSettingCard>;
}
