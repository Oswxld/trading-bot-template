import React,{useEffect,useRef,useState} from 'react';
import {validateCopySettings,validateCopySettingsDraft,COPY_SETTINGS_VERSION} from '@/services/copy-trading-settings.mjs';
const sizingModes=[
 {id:'fixed',label:'Fixed Stake',description:'Uses this exact amount on each copied trade.',field:'fixedStake',placeholder:'Amount'},
 {id:'exact',label:'Exact Master Stake',description:'Matches the master stake, subject to your own limits.',tag:'1:1 Match'},
 {id:'multiplier',label:'Stake Multiplier',description:'Scales the master stake by your selected multiplier.',field:'multiplier',placeholder:'Multiplier'}
];
const limits=[
 {id:'maxStake',label:'Maximum Stake per Trade',description:'Skip trades above this amount.',placeholder:'Amount'},
 {id:'maxConcurrent',label:'Maximum Concurrent Contracts',description:'Limits open copied trades.',step:'1',placeholder:'Contracts'},
 {id:'stopLoss',label:'Stop Loss',description:'Pause when the loss limit is reached.',placeholder:'Amount'},
 {id:'takeProfit',label:'Take Profit',description:'Pause when the profit target is reached.',placeholder:'Amount'}
];
const emptyDraft=()=>({mode:'fixed',fixedStake:'',multiplier:'',maxStake:'',maxConcurrent:'',stopLoss:'',takeProfit:''});

const fieldLabels={mode:'Stake sizing',fixedStake:'Fixed stake',multiplier:'Multiplier',maxStake:'Maximum stake',maxConcurrent:'Maximum concurrent contracts',stopLoss:'Stop loss',takeProfit:'Take profit'};
const errorLabels={POSITIVE_DECIMAL_REQUIRED:'Enter a positive amount with at most two decimal places.',POSITIVE_MULTIPLIER_REQUIRED:'Enter a multiplier from 0.01 to 100.',INVALID_CONCURRENCY_LIMIT:'Enter a whole number from 1 to 100.',FIXED_STAKE_EXCEEDS_LIMIT:'Fixed stake must not exceed maximum stake.',STAKE_EXCEEDS_STOP_LOSS:'Maximum stake must not exceed stop loss.'};
function parseConfiguration(data,id){
 const c=data?.configuration;
 if(data?.success!==true||data.executionEnabled!==false||c?.executionAuthorized!==false||c.recordId!==id.recordId||c.accountId!==id.accountId||c.accountType!==id.accountType||
 typeof c.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(c.currency)||c.settingsVersion!==COPY_SETTINGS_VERSION||!Number.isSafeInteger(c.revision)||c.revision<0||c.revision>2147483647)return null;
 if(c.revision===0)return c.settings===null?{currency:c.currency,revision:0,settings:null}:null;
 const checked=validateCopySettings(c.settings);
 return checked.ok&&Number.isFinite(Date.parse(c.updatedAt))?{currency:c.currency,revision:c.revision,settings:checked.settings}:null;
}
const toDraft=settings=>settings?{...settings,fixedStake:settings.fixedStake??'',multiplier:settings.multiplier??'',maxConcurrent:String(settings.maxConcurrent)}:emptyDraft();
export default function FollowerSettings({accountId,accountType,recordId,getSessionToken}){
 const [draft,setDraft]=useState(emptyDraft),[configuration,setConfiguration]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[errors,setErrors]=useState({});
 const pending=useRef(null);
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
 const update=(key,value)=>{setDraft(previous=>({...previous,[key]:value}));setErrors({});setMessage('');};
 async function request(action){
  if(!recordId||pending.current||(action==='save'&&!configuration))return;
  const token=getSessionToken?.();
  if(!token){setConfiguration(null);setMessage('Your Deriv session must be verified again.');return;}
  const id={recordId,accountId,accountType};
  const payload={action,...id};
  if(action==='save'){
   const checked=validateCopySettingsDraft(draft);
   if(!checked.ok){setErrors(checked.errors);return;}
   Object.assign(payload,{currency:configuration.currency,expectedRevision:configuration.revision,settings:checked.settings});
  }
  const controller=new AbortController();pending.current=controller;
  setBusy(true);setErrors({});setMessage(action==='read'?'Loading settings…':'Saving settings…');
  const timer=setTimeout(()=>controller.abort(),30000);
  const current=()=>pending.current===controller&&getSessionToken?.()===token;
  try{
   const response=await fetch('/api/copy-trading/settings',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});
   const data=await response.json();
   if(!current())return;
   const next=response.ok&&!controller.signal.aborted?parseConfiguration(data,id):null;
   if(!next||(action==='save'&&(next.revision!==payload.expectedRevision+1||next.currency!==payload.currency||!next.settings||Object.keys(payload.settings).some(k=>payload.settings[k]!==next.settings[k])))){
    setConfiguration(null);
    setMessage(response.status===409?'Settings changed or authorisation expired. Load settings again before saving.':'Settings could not be confirmed. Load settings again before saving.');
    return;
   }
   setConfiguration(next);
   if(next.settings)setDraft(toDraft(next.settings));
   setMessage(action==='save'?'Settings saved — copying remains disabled.':next.settings?'Saved settings loaded.':'No settings saved yet. Set your preferences and save.');
  }catch{if(current()){setConfiguration(null);setMessage('Settings could not be confirmed. Load settings again before saving.');}}
  finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 }
 return <section className='ct-card ct-settings' aria-label='Copy Settings'>
    <header><h2>Copy Settings</h2><p className='ct-muted'>{recordId?'Save preferences for the verified pending authorisation. Copy execution stays disabled.':'Draft only — check authorisation to save or restore preferences.'}</p></header>
    <fieldset disabled={busy}><legend>Stake sizing</legend>{sizingModes.map(mode=><div className={'ct-stake-choice'+(draft.mode===mode.id?' is-selected':'')} key={mode.id} onClick={()=>{if(!busy)update('mode',mode.id);}}>
     <input type='radio' name='ct-sizing' id={'ct-mode-'+mode.id} checked={draft.mode===mode.id} onChange={()=>update('mode',mode.id)} />
     <label htmlFor={'ct-mode-'+mode.id}><strong>{mode.label}</strong><small>{mode.description}</small></label>
     {mode.field?<input type='number' aria-label={mode.label+' value'} step='0.01' min='0.01' inputMode='decimal' placeholder={mode.placeholder} disabled={busy||draft.mode!==mode.id} value={draft[mode.field]} onChange={e=>update(mode.field,e.target.value)}/>:<span className='ct-choice-tag'>{mode.tag}</span>}
    </div>)}</fieldset>
    <div className='ct-risk-grid'>{limits.map(limit=><label key={limit.id} className='ct-risk-field'><strong>{limit.label}</strong><input disabled={busy} aria-label={limit.label} type='number' inputMode={limit.step?'numeric':'decimal'} min={limit.step?'1':'0.01'} step={limit.step||'0.01'} placeholder={limit.placeholder} value={draft[limit.id]} onChange={e=>update(limit.id,e.target.value)}/><small>{limit.description}</small></label>)}</div>
    {configuration&&<p className='ct-muted'>Account currency: <strong>{configuration.currency}</strong> · Revision {configuration.revision}</p>}
    <div className='ct-settings-actions'>
     <button type='button' disabled={!recordId||busy} onClick={()=>void request('read')}>Load saved settings</button>
     <button type='button' className='ct-primary' disabled={!recordId||!configuration||busy} onClick={()=>void request('save')}>Save Settings</button>
    </div>
    {message&&<p role='status' className='ct-settings-message'>{message}</p>}
    {Object.keys(errors).length>0&&<div role='alert' className='ct-settings-errors'>{Object.entries(errors).map(([key,value])=><p key={key}>{fieldLabels[key]||'Settings'}: {errorLabels[value]||'Invalid value'}</p>)}</div>}
    <div className='ct-risk-note'><b aria-hidden='true'>ⓘ</b><p>Copying does not guarantee identical entry prices, ticks or trading results. Risk limits are not active until copy trading is authorised and enabled.</p></div>
   </section>;
}
