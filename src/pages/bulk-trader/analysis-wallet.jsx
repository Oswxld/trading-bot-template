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
 useEffect(()=>{const timer=setInterval(()=>tick(n=>n+1),500);return()=>clearInterval(timer);},[]);
 const balance=readLiveAnalysisWallet(session);
 return <div className='quant-wallet-header'>
  <div><span>{simulated?'Simulated wallet balance':'Live wallet balance'}</span><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong></div>
  <small>{session.identity?session.identity.mode.toUpperCase()+' · '+session.identity.id:'Account not connected'}<br/>{balance===null?'Awaiting verified balance':simulated?'SIMULATED — NO REAL FUNDS':'Selected Options account'}</small>
 </div>;
}
