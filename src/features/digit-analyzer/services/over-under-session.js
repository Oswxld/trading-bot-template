import {bulkSummary} from './bulk-execution.mjs';
// Session limits and exposure are independent of contract selection.
export const MAX_SESSION_TRADES=20000;
export const validConcurrency=n=>Number.isInteger(n)&&n>=1&&n<=MAX_SESSION_TRADES;
export const concurrencyLimit=r=>r.execution==='sequential'&&!r.bulk?1:validConcurrency(r.maxConcurrent)?r.maxConcurrent:1;
export const pendingPurchases=r=>r.bulk?(r.pending||0):(r.busy?1:0);
export const hasPurchaseSlot=r=>r.open.size+pendingPurchases(r)<concurrencyLimit(r);
// Pending requests reserve a slot and funds; a confirmed contract owns the slot until settlement.
export const availablePurchaseSlots=r=>Math.max(0,Math.min(concurrencyLimit(r)-r.open.size-pendingPurchases(r),r.limit-r.purchased-pendingPurchases(r),Number.isFinite(r.stake)&&r.stake>0?Math.floor((availableFunds(r)+1e-9)/r.stake):0));
export const validSessionLimits=(limit,lossLimit)=>Number.isInteger(limit)&&limit>=1&&limit<=MAX_SESSION_TRADES&&Number.isInteger(lossLimit)&&lossLimit>=0&&lossLimit<=MAX_SESSION_TRADES;
export const availableFunds=r=>Math.max(0,Math.min(r.balance,r.brokerBalance)-r.reserved);
export const affordable=(r,stake=r.stake)=>Number.isFinite(stake)&&stake>0&&availableFunds(r)+1e-9>=stake;
export const stopReason=r=>{
 if(r.purchased>=r.limit)return 'Maximum purchases reached';
 if(r.profit>=r.target)return 'Take-profit trigger reached';
 if(r.profit<=-r.maxLoss+1e-8)return 'Stop-loss trigger reached';
 if(r.lossLimit>0&&r.losses>=r.lossLimit)return 'Consecutive-loss limit reached';
 // A variable stake is checked using the new sizing decision only when flat,
 // and again immediately before dispatch. The previous trade's stake must
 // not stop a session before its verified win/reset has been applied.
 if(!r.sizing&&!r.bulk&&r.execution==='sequential'&&r.profit-r.stake < -r.maxLoss-1e-8)return 'Next stake would exceed sequential stop loss';
 return '';
};
export const canStartPurchase=r=>r.running&&!r.busy&&!stopReason(r)&&hasPurchaseSlot(r)&&affordable(r);
export const createSessionSummary=r=>({execution:r.execution,maxConcurrent:concurrencyLimit(r),slots:availablePurchaseSlots(r),limit:r.limit,purchased:r.purchased,count:r.count,profit:r.profit,wins:r.wins,lost:r.lost,pending:pendingPurchases(r),open:r.open.size,exposure:r.reserved+[...r.open.values()].reduce((n,x)=>n+x.price,0),balance:availableFunds(r),perMinute:r.purchased/Math.max(1,(performance.now()-r.startedAt)/1000)*60,...bulkSummary(r)});
export const pruneReport=(rows,limit=500)=>{
 const active=rows.filter(x=>!x.reconciled&&['buying','open','unconfirmed'].includes(x.status));
 const inactive=rows.filter(x=>!active.includes(x)).slice(0,Math.max(0,limit-active.length));
 const keep=new Set([...active,...inactive]);return rows.filter(x=>keep.has(x));
};
