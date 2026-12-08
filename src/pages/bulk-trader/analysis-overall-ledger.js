import { analysisSessionMetrics } from './analysis-session-metrics';
import { analysisEpoch, currentAnalysisEpoch, analysisKey } from '@/utils/analysis-report-period';
const empty=()=>({purchased:0,settled:0,wins:0,losses:0,stake:0,payout:0,profit:0,open:0,pending:0,unresolved:0,exposure:0,grossProfit:0,grossLoss:0,peak:0,drawdown:0});
const fresh=epoch=>({trackingId:globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random(),epoch,startedAt:Date.now(),startBalance:null,executions:0,completed:0,totals:empty(),byMode:{},last:{}});
const bad=new Set(),active=new Set();
const finite=n=>typeof n==='number'&&Number.isFinite(n);
export const overallIdentity=(a,simulated=false,owner='')=>a?.id&&a?.currency&&(a.verified||simulated&&owner)&&(!simulated||owner)?{kind:simulated?'paper':'broker',owner:simulated?owner:'',id:a.id,currency:a.currency,mode:a.mode}:null;
const keyFor=i=>analysisKey(i.kind,i.owner,i.id,i.currency);
function load(i,epoch){
 if(!i||!epoch)return null;const key=keyFor(i);
 if(bad.has(key+'|'+epoch))return null;
 try{const raw=sessionStorage.getItem(key);if(!raw)return fresh(epoch);const d=JSON.parse(raw);return d?.epoch===epoch&&d.totals&&d.last&&d.byMode?d:fresh(epoch);}catch{return null;}
}
function save(i,epoch,d){try{sessionStorage.setItem(keyFor(i),JSON.stringify(d));return true;}catch{bad.add(keyFor(i)+'|'+epoch);return false;}}
export const readOverall=i=>{if(!i)return null;try{return load(i,analysisEpoch(i.kind));}catch{return null;}};
export function beginOverall(i,family,symbol,settings,balance){
 if(!i)return null;
 try{
  const epoch=analysisEpoch(i.kind),d=load(i,epoch);if(!d)return null;
  if(d.startBalance===null&&finite(balance))d.startBalance=balance;
  if(!d.trackingId)d.trackingId=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random();
  const id=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random();
  d.executions++;d.last[family]={id,symbol,settings,totals:empty(),ended:false,startedAt:Date.now()};
  if(!save(i,epoch,d))return null;
  const h={i,epoch,id,family,trackingId:d.trackingId,rows:new Map(),ended:false};active.add(h);return h;
 }catch{return null;}
}
const fields=['purchased','settled','wins','losses','stake','payout','profit','open','pending','unresolved','exposure'];
export function applyOverallDelta(total,previous,next){
 const a=analysisSessionMetrics(previous?[previous]:[]),b=analysisSessionMetrics(next?[next]:[]);
 for(const k of fields)total[k]+=b[k]-a[k];
 if(!a.settled&&b.settled){total.grossProfit+=Math.max(0,b.profit);total.grossLoss+=Math.max(0,-b.profit);total.peak=Math.max(total.peak,total.profit);total.drawdown=Math.max(total.drawdown,total.peak-total.profit);}
 return total;
}
function withHandle(h,update){
 if(!h||h.ended)return;
 try{if(currentAnalysisEpoch(h.i.kind)!==h.epoch)return;const d=load(h.i,h.epoch),last=d?.last[h.family];if(!d||last?.id!==h.id)return;update(d,last);return save(h.i,h.epoch,d);}catch{/* reporting never changes execution */}
}
export function recordOverall(h,row){
 if(!h||!row?.localId||h.ended)return;
 try {
 const previous=h.rows.get(row.localId);
 if(previous&&analysisSessionMetrics([previous]).settled)return;
 const next={...previous,...row};if(previous&&JSON.stringify(previous)===JSON.stringify(next))return;
 const recorded=withHandle(h,(d,last)=>{applyOverallDelta(d.totals,previous,next);const mode=d.byMode[h.family]||empty();applyOverallDelta(mode,previous,next);d.byMode[h.family]=mode;applyOverallDelta(last.totals,previous,next);});
 h.rows.set(row.localId,next);
 if(recorded)return {epoch:h.epoch,id:h.id,family:h.family,trackingId:h.trackingId};
 }catch{/* reporting errors must not interfere with a purchase or settlement */}
}
export function completeOverall(h){if(!h||h.ended)return;withHandle(h,(d,last)=>{last.ended=true;last.endedAt=Date.now();d.completed++;});h.ended=true;active.delete(h);h.rows.clear();}
export function resetOverall(i,balance){
 if(!i)return false;try{const epoch=analysisEpoch(i.kind);if([...active].some(h=>!h.ended&&h.epoch===epoch&&keyFor(h.i)===keyFor(i)))return false;
 const old=load(i,epoch),d=fresh(epoch);d.last=old?.last||{};if(finite(balance))d.startBalance=balance;bad.delete(keyFor(i)+'|'+epoch);return save(i,epoch,d);}catch{return false;}
}
export const sameConfiguration=(a,b)=>!!a&&!!b&&JSON.stringify(a)===JSON.stringify(b);
// Realised-payout scenario only, not Deriv's verified commission. Demo and
// paper results are explicitly hypothetical; no actual revenue is implied.
export const realizedMarkupEstimate=(total,identity)=>identity&&['broker','paper'].includes(identity.kind)&&['real','demo'].includes(identity.mode)&&finite(total?.payout)?Math.max(0,total.payout)*.03:null;

// Late, broker-verified correction of a previously accounted unresolved row.
// Provenance is persisted with new rows. Legacy rows are repaired in the
// transaction report only: their aggregate membership cannot be assumed.
export function recoverOverallSettlement(identity,previous,next){
 const ref=previous?.overallRecovery;
 if(!identity||!ref||!previous.localId||!['open','buying','unconfirmed'].includes(previous.status)||
    !['won','lost'].includes(next?.status)||!analysisSessionMetrics([next]).settled)return false;
 try{
  if(currentAnalysisEpoch(identity.kind)!==ref.epoch)return false;
  const d=load(identity,ref.epoch);if(!d||d.trackingId!==ref.trackingId)return false;
  const last=d.last[ref.family],mode=d.byMode[ref.family];
  if(!mode||!['matches','over-under'].includes(ref.family))return false;
  d.recoveredOrders=d.recoveredOrders||{};
  if(d.recoveredOrders[previous.localId])return false;
  applyOverallDelta(d.totals,previous,next);applyOverallDelta(mode,previous,next);
  if(last?.id===ref.id)applyOverallDelta(last.totals,previous,next);
  d.recoveredOrders[previous.localId]=true;
  return save(identity,ref.epoch,d);
 }catch{return false;}
}
