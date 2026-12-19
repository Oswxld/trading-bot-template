/** Single-contract, virtual-money recovery. Integer cents; no guaranteed recovery. */
export const MAX_PAPER_STAKE=100000;
export type RecoveryRules=Readonly<{mode:'fixed'|'martingale'|'cumulative';multiplier:number;maxAttempts:number|null;target:number|null;lossLimit:number|null;action:'reset'|'pause'|'stop'}>;
export type RecoveryLedger=Readonly<{loss:number;attempts:number;totalAttempts:number;recoveredCycles:number;acceptedLoss:number;target:number;lastStake:number;paused:boolean}>;
export const emptyRecovery=():RecoveryLedger=>({loss:0,attempts:0,totalAttempts:0,recoveredCycles:0,acceptedLoss:0,target:0,lastStake:0,paused:false});
export const acceptCycleLoss=(r:RecoveryLedger):RecoveryLedger=>({...r,acceptedLoss:r.acceptedLoss+r.loss,loss:0,attempts:0,target:0,lastStake:0,paused:false});
/** Find the smallest bounded stake whose modeled net payout covers the
 * outstanding loss plus target. Search exact rounded payouts, not gross odds. */
export function nextRecoveryStake(base:number,r:RecoveryLedger,c:RecoveryRules,payout:(stake:number)=>number|null):number|null{
 if(!r.loss||c.mode==='fixed')return base;
 if(c.mode==='martingale'){
  const next=Math.ceil(r.lastStake*c.multiplier-1e-8);
  return Number.isSafeInteger(next)&&next>=base&&next<=MAX_PAPER_STAKE?next:null;
 }
 const need=r.loss+r.target;
 const covers=(n:number)=>{const p=payout(n);return p!==null&&p-n>=need;};
 if(!Number.isSafeInteger(need)||!covers(MAX_PAPER_STAKE))return null;
 let lo=base,hi=MAX_PAPER_STAKE;
 while(lo<hi){const mid=Math.floor((lo+hi)/2);if(covers(mid))hi=mid;else lo=mid+1;}
 return lo;
}
export function recordRecovery(r:RecoveryLedger,c:RecoveryRules,stake:number,profit:number,baseProfit:number):{ledger:RecoveryLedger;limit:boolean}{
 if(c.mode==='fixed')return {ledger:r,limit:false};
 const recovering=r.loss>0,attempts=r.attempts+Number(recovering),totalAttempts=r.totalAttempts+Number(recovering);
 if(profit>0&&(!recovering||c.mode==='martingale'||profit>=r.loss)){
  return {ledger:{...r,loss:0,attempts:0,totalAttempts,lastStake:0,target:0,paused:false,recoveredCycles:r.recoveredCycles+Number(recovering&&profit>=r.loss),acceptedLoss:r.acceptedLoss+(recovering?Math.max(0,r.loss-profit):0)},limit:false};
 }
 const loss=Math.max(0,r.loss-profit),target=recovering?r.target:c.target??baseProfit;
 const ledger={...r,loss,attempts,totalAttempts,target,lastStake:stake};
 return {ledger,limit:loss>0&&((c.maxAttempts!==null&&attempts>=c.maxAttempts)||(c.lossLimit!==null&&loss>=c.lossLimit))};
}
