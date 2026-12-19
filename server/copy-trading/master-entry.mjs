// A direct Matches order has no proposal ID. Its caller's source tick is a
// dispatch deadline, not a claim of actual contract entry/settlement timing.
export function prepareMasterEntry(entry,direct,clock=Date.now){
 const p=direct?.parameters,symbol=p?.underlying_symbol;
 if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).length!==1||
   !Number.isSafeInteger(entry.tickEpoch)||entry.tickEpoch<1||entry.tickEpoch>Math.floor(Number.MAX_SAFE_INTEGER/1000)-2||
   p?.contract_type!=='DIGITMATCH'||p.duration!==1||p.duration_unit!=='t'||p.currency!=='USD'||
   typeof symbol!=='string'||! /^(?:R_\d+|1HZ\d+V)$/.test(symbol))throw Error('MASTER_ENTRY_INVALID');
 const expected=Object.freeze({tickEpoch:entry.tickEpoch}),cadence=/^1HZ/.test(symbol)?1:2;
 return Object.freeze({expected,fresh:()=>{const now=clock();return Number.isSafeInteger(now)&&now>=expected.tickEpoch*1000&&now<(expected.tickEpoch+cadence)*1000;}});
}
// Only the authenticated, correlated buy acknowledgement supplies payout.
// Missing or malformed payout is not invented from stake or quote estimates.
export function confirmedBuyPayout(message,price){
 const raw=message?.buy?.payout;
 if(typeof raw!=='number'&&!(typeof raw==='string'&&/^\d+(?:\.\d{1,2})?$/.test(raw)))return {};
 const n=Number(raw),minor=Math.round(n*100);
 return Number.isSafeInteger(minor)&&Math.abs(n*100-minor)<1e-6&&n>price?{buyPayout:minor/100}:{};
}
