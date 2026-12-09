// Public-market feed only. No trading requests or automatic authorization.
export const MARKET_STALE_MS=6000;
export function marketFeedHealthy(view,now){
 return view.phase==='ready'&&view.connection==='live'&&view.status==='streaming'&&!!view.symbol&&!!view.tickId&&
 Number.isFinite(view.tickAt)&&now-view.tickAt<=MARKET_STALE_MS;
}
export function marketRecoveryDue(view,now,lastReload,failures,explicit=false){
 if(marketFeedHealthy(view,now))return false;
 const delay=Math.min(30000,8000*Math.pow(2,Math.min(2,Math.max(0,failures-1))));
 if(lastReload!==null&&now-lastReload<delay)return false;
 const elapsed=now-view.stateSince;
 if(view.phase==='loading'||view.connection==='connecting'||view.connection==='reconnecting')return elapsed>=30000;
 if(view.phase==='empty')return explicit||elapsed>=15000;
 if(view.phase==='error'||view.connection==='error'||view.status==='error')return true;
 if(view.phase==='ready'&&view.connection==='live'&&view.status==='streaming')return true;
 return elapsed>=(explicit?5000:12000);
}
