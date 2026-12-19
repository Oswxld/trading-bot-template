import type { RecoveryState } from './recovery';
export type QuoteBasis=Readonly<{symbol:string;stakeCents:number;payoutCents:number;quotedAt:number;sourceId:string}>;
type PreviewInput=Readonly<{stakeCents:number;cycle:RecoveryState|null;recoveryEnabled:boolean;active:boolean;paused:boolean;blocked:boolean;paperMultiplier?:number;quote?:QuoteBasis|null;symbol:string;now:number}>;
const valid=(v:number)=>Number.isSafeInteger(v)&&v>0;
export function roundPreview(i:PreviewInput){
 const validStake=valid(i.stakeCents)&&valid(i.stakeCents*3);
 const stake=validStake?i.stakeCents:null,cost=stake===null?null:stake*3;
 const loss=i.active&&i.recoveryEnabled?i.cycle?.lossCents??0:0;
 const attempt=loss>0?(i.cycle?.attempts??0)+1:0;
 const state=!i.recoveryEnabled?'off':i.paused?'paused':i.blocked?'blocked':loss>0?'active':'ready';
 let payout:number|null=null;
 let basis:'paper'|'estimate'|'unavailable'='unavailable';
 if(stake!==null&&i.paperMultiplier!==undefined&&valid(stake*i.paperMultiplier)){
   payout=stake*i.paperMultiplier;basis='paper';
 }else if(stake!==null&&i.quote&&i.quote.symbol===i.symbol&&valid(i.quote.stakeCents)&&valid(i.quote.payoutCents)&&i.now>=i.quote.quotedAt&&i.now-i.quote.quotedAt<=45000){
   const estimate=Math.floor(stake*i.quote.payoutCents/i.quote.stakeCents+1e-8);
   if(valid(estimate)){payout=estimate;basis='estimate';}
 }
 const net=payout!==null&&cost!==null?payout-cost:null;
 return {stake,cost,payout,net,loss,attempt,state,basis,cycleNet:net===null?null:net-loss,cycleExposure:cost===null?null:cost+loss};
}
