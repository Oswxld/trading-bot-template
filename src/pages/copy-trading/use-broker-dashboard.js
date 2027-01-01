import {api_base} from '@/external/bot-skeleton';
import {hasActiveBulkRun} from '../bulk-trader/bulk-request-safety';
import {broadcasts} from './broadcast-session.mjs';
import {useCallback,useEffect,useRef,useState} from 'react';
export default function useBrokerDashboard({accountId,accountType,role,enabled,getSessionToken}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [sources,setSources]=useState([]);
 const [attached,setAttached]=useState(false);
 const [balances,setBalances]=useState({});
 const pending=useRef(null),tokenGetter=useRef(getSessionToken);tokenGetter.current=getSessionToken;
 const page=useRef({search:'',offset:0,tradeOffset:0});
 const request=useCallback(async(action,fields={})=>{
  if(!enabled||pending.current)return null;
  const token=tokenGetter.current?.();
  if(!token){setData(null);setBalances({});setError('Session changed. Sign in again.');return null;}
  const controller=new AbortController();pending.current=controller;setBusy(true);setError('');
  const timer=setTimeout(()=>controller.abort(),35000);
  try{
   const response=await fetch('/api/copy-trading/dashboard',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({accountId,accountType,action,...fields})});
   if(!response.ok)throw Error('unavailable');
   const result=await response.json();
   if(controller.signal.aborted||pending.current!==controller||tokenGetter.current?.()!==token||result?.success!==true)throw Error('unverified response');
   return result;
  }catch{
   if(pending.current===controller){setError(action==='dashboard'?'Broker activity unavailable. Refresh to try again.':'Request outcome unconfirmed. Refresh before trying again.');if(action==='dashboard'||action==='broadcast'||action==='share'){setData(null);setBalances({});}}
   return null;
  }finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 },[accountId,accountType,enabled]);
 const refresh=useCallback(async(change={})=>{
  if(!enabled||pending.current)return;
  const next={...page.current,...change};page.current=next;
  const result=await request('dashboard',next),d=result?.dashboard;
  if(!d)return;
  if(d.accountId!==accountId||d.accountType!==accountType||d.role!==role||d.ledgerCurrency!=='USD'||!d.summary||!d.broadcast||!Array.isArray(d.followers)||!Array.isArray(d.activity)||
   (role==='follower'&&[...d.followers,...d.activity].some(x=>x.accountId!==accountId))){
   setData(null);setBalances({});setError('Activity identity could not be verified.');return;
  }
  if(role==='master'){
   try{
    const joined=broadcasts.refresh(accountId,accountType,tokenGetter.current?.(),d.broadcast);
    if(joined)setSources(broadcasts.capture(accountId,accountType,tokenGetter.current).sources);
    setAttached(joined);
   }
   catch{setData(null);setError('Could not verify broadcasting. Refresh Copy Trading.');return;}
  }
  setData(d);setBalances(prev=>Object.fromEntries(Object.entries(prev).filter(([id])=>role==='follower'?id===accountId:d.followers.some(f=>f.accountId===id&&f.balanceShared))));
 },[accountId,accountType,role,enabled,request]);
 useEffect(()=>{if(enabled)void refresh();return()=>{pending.current?.abort();pending.current=null;};},[enabled,refresh]);
 const trading=()=>hasActiveBulkRun(accountId)||api_base.is_running;
 const broadcast=async command=>{
  if(role!=='master'||!data?.broadcast?.managed||pending.current||!enabled)return;
  if(['start','resume'].includes(command)&&trading()){setError('Stop the current trading run before broadcasting.');return;}
  try{
   const revision=data.broadcast.revision;
   const confirm=broadcasts.begin(accountId,accountType,tokenGetter.current?.(),command,revision,sources);
   setAttached(false);
   const result=await request('broadcast',{command,expectedRevision:revision});
   if(!result)return;
   confirm(result.broadcast,tokenGetter.current?.());
   setData({...data,broadcast:result.broadcast});
   setAttached(result.broadcast.state==='active');
   if(command==='stop')setSources([]);
   await refresh();
  }catch{setData(null);setError('Broadcast change unconfirmed. Refresh Copy Trading before trading.');}
 };
 const attach=()=>{
  if(!enabled||pending.current||role!=='master'||!data)return;
  if(trading()){setError('Stop the current trading run before broadcasting.');return;}
  try{
   broadcasts.attach(accountId,accountType,tokenGetter.current?.(),data.broadcast,sources);
   setAttached(true);setError('');
  }catch{setError('Check the broadcasting session and refresh Copy Trading.');}
 };
 const detach=()=>{
  if(trading()){setError('Stop the current trading run before switching to personal trading.');return;}
  try{broadcasts.clear(accountId);setAttached(false);setSources([]);setError('');setData(previous=>previous&&{...previous,privateTab:true});}
  catch{setError('Could not switch to personal trading.');}
 };
 const share=async allowed=>{
  const member=data?.followers?.[0];if(!member)return;
  const result=await request('share',{allowed,expectedRevision:member.shareRevision});
  if(result)await refresh();
 };
 const balance=async target=>{
  setBalances(prev=>{const next={...prev};delete next[target];return next;});
  const r=await request('balance',{target}),b=r?.balance;
  if(b?.accountId!==target||typeof b.balance!=='number'||!Number.isFinite(b.balance)||b.balance<0||! /^[A-Z0-9]{2,12}$/.test(b.currency??'')||!Number.isFinite(Date.parse(b.asOf)))return;
  setBalances(prev=>({...prev,[target]:b}));
 };
 const chooseSources=next=>{
  if(role==='master'&&enabled&&!attached&&!pending.current)setSources(next);
 };
 return {data,busy,error,balances,refresh,broadcast,attached,attach,detach,share,balance,sources,chooseSources};
}
