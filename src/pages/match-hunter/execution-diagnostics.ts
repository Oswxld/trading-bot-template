export const DIAGNOSTIC_TICKS=100;
export const DIAGNOSTIC_ROUNDS=30;
export const DIAGNOSTIC_STAKE_CENTS=35;
export const DIAGNOSTIC_LOSS_CENTS=1050;
export const DIAGNOSTIC_SECONDS=300;
export const diagnosticClock=()=>performance.now();
export function percentile(values:number[],p:number):number|null{if(!values.length)return null;const ordered=[...values].sort((a,b)=>a-b);return ordered[Math.max(0,Math.ceil(p*ordered.length)-1)];}
