import { useCallback,useEffect,useRef,useState } from 'react';
import { marketFeedHealthy,marketRecoveryDue } from '../services/market-recovery-policy';

type FeedView={phase:string;connection:string;status:string;symbol:string;tickId:string|null;tickAt:number;stateSince:number};
type Inputs=Pick<FeedView,'phase'|'connection'|'status'|'symbol'|'tickId'> & {reload:()=>void};
export function useMarketRecovery({phase,connection,status,symbol,tickId,reload}:Inputs){
 const now=performance.now();
 const view=useRef<FeedView>({phase,connection,status,symbol,tickId,tickAt:now,stateSince:now});
 const prior=view.current;
 const newTick=!!tickId&&(tickId!==prior.tickId||symbol!==prior.symbol);
 const stateChanged=phase!==prior.phase||connection!==prior.connection||status!==prior.status||symbol!==prior.symbol;
 view.current={phase,connection,status,symbol,tickId,tickAt:newTick?now:prior.tickAt,stateSince:stateChanged?now:prior.stateSince};
 const [recovering,setRecovering]=useState(false);
 const retry=useRef<{last:number|null;failures:number;awaiting:boolean;oldTick:string|null}>({last:null,failures:0,awaiting:false,oldTick:null});
 const reloadRef=useRef(reload);reloadRef.current=reload;
 const check=useCallback((explicit=false)=>{
  const t=performance.now(),v=view.current,r=retry.current;
  // Do not consider the pre-reload observation a recovered feed.
  if(marketFeedHealthy(v,t)&&(!r.awaiting||v.tickId!==r.oldTick)){
   r.awaiting=false;r.failures=0;setRecovering(false);return;
  }
  const failed=v.phase==='error'||v.status==='error'||v.connection==='error'||v.phase==='empty';
  const stalled=v.status==='streaming'&&v.tickId&&t-v.tickAt>6000;
  const due=marketRecoveryDue(v,t,r.last,r.failures,explicit);
  if(explicit||failed||stalled||r.awaiting||due)setRecovering(true);
  if(!due)return;
  r.last=t;r.failures++;r.awaiting=true;r.oldTick=v.tickId;
  // The existing catalog reload disposes the previous public socket and
  // rebuilds history/tick subscription on exactly one replacement socket.
  reloadRef.current();
 },[]);
 useEffect(()=>{
  const poll=()=>{if(document.visibilityState!=='hidden')check();};
  const timer=window.setInterval(poll,1000);
  document.addEventListener('visibilitychange',poll);
  poll();
  return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',poll);};
 },[check]);
 const checkOnRun=useCallback(()=>check(true),[check]);
 return {recovering,checkOnRun};
}
