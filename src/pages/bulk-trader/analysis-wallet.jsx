import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';
import { parseFiniteBalance } from '@/utils/balance-utils';
export function readLiveAnalysisWallet(session) {
 const i=session?.identity;if(!i)return null;
 if(i.kind==='paper')return parseFiniteBalance(session.wallet);
 const client=globalObserver.getState('client.store');
 if(!client?.is_logged_in||client.is_account_regenerating||client.loginid!==i.id||client.currency!==i.currency||
 api_base.account_id!==i.id||api_base.account_info?.loginid!==i.id||api_base.account_info?.currency!==i.currency||
 !api_base.is_authorized||api_base.api?.isAdminSimulation||api_base.api?.connection?.readyState!==1)return null;
 return parseFiniteBalance(client.balance);
}
export default function AnalysisWallet({session,currency,simulated}){
 const [,tick]=useState(0);
 const [live,setLive]=useState(null);
 const identity=session?.identity;
 useEffect(()=>{const timer=setInterval(()=>tick(n=>n+1),500);return()=>clearInterval(timer);},[]);
 useEffect(()=>{
  if(identity?.kind!=='broker')return;
  let disposed=false,subscription=null,previousSocket=null,previousApi=null;
  const bind=()=>{
   const api=api_base.api,socket=api?.connection;
   if(previousSocket===socket&&previousApi===api)return;
   subscription?.unsubscribe?.();previousSocket=socket;previousApi=api;
   try{subscription=api?.onMessage?.().subscribe(event=>{
    const data=event?.data||event,b=data?.balance,reported=b?.loginid||b?.account_id;
    if(disposed||api_base.api!==api||api.connection!==socket||socket?.readyState!==1||
       api_base.account_id!==identity.id||api_base.account_info?.loginid!==identity.id||
       !api_base.is_authorized||api.isAdminSimulation||data?.msg_type!=='balance'||
       !b||(reported&&String(reported)!==identity.id)||b.currency!==identity.currency)return;
    const amount=parseFiniteBalance(b.balance);
    if(amount!==null&&amount>=0)setLive({id:identity.id,currency:identity.currency,socket,balance:amount});
   });}catch{/* fallback to verified client store */}
  };
  bind();const timer=setInterval(bind,500);
  return()=>{disposed=true;clearInterval(timer);subscription?.unsubscribe?.();};
 },[identity?.id,identity?.currency,identity?.kind]);
 const verified=readLiveAnalysisWallet(session);
 const balance=verified!==null&&identity?.kind==='broker'&&live?.id===identity.id&&live?.currency===identity.currency&&live?.socket===api_base.api?.connection?live.balance:verified;
 return <div className='quant-wallet-header'>
  <div><span>{simulated?'Simulated wallet balance':'Live wallet balance'}</span><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong></div>
  <small>{session.identity?session.identity.mode.toUpperCase()+' · '+session.identity.id:'Account not connected'}<br/>{balance===null?'Awaiting verified balance':simulated?'SIMULATED — NO REAL FUNDS':'Selected Options account'}</small>
 </div>;
}
