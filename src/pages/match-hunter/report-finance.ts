import type {PaperRound} from './paper-session';
import type {BrokerRound} from './broker-contracts';
export type FinancialTotals=Readonly<{grossProfitCents:number;grossLossCents:number;netCents:number;settled:number}>;
export const zeroTotals:FinancialTotals={grossProfitCents:0,grossLossCents:0,netCents:0,settled:0};
/** Gross figures are sums of individual settled contract profits and losses,
 * not gross payout or the sum of positive/negative round nets. */
export function financialTotals(profits:readonly number[]):FinancialTotals{
 let grossProfitCents=0,grossLossCents=0;
 for(const p of profits){if(!Number.isSafeInteger(p))throw Error('Invalid settled amount');if(p>0)grossProfitCents+=p;else grossLossCents-=p;}
 if(!Number.isSafeInteger(grossProfitCents)||!Number.isSafeInteger(grossLossCents))throw Error('Financial total exceeds safe precision');
 return {grossProfitCents,grossLossCents,netCents:grossProfitCents-grossLossCents,settled:profits.length};
}
export const paperTotals=(rounds:readonly PaperRound[])=>financialTotals(rounds.flatMap(r=>r.legs.map(l=>l.profitCents)));
export const brokerTotals=(rounds:readonly BrokerRound[])=>financialTotals(rounds.flatMap(r=>r.results.flatMap(l=>l.state==='settled'?[l.leg.profitCents]:[])));
export type LedgerScope='paper'|`real:${string}`|`demo:${string}`;
type Ledger=Record<string,FinancialTotals>;
const key=(scope:LedgerScope)=>'match-hunter:reports:v1:'+scope;
function readLedger(storage:Storage,scope:LedgerScope):Ledger{
 const raw=storage.getItem(key(scope));
 if(!raw)return {};
 const rows=JSON.parse(raw) as Ledger;
 if(!rows||typeof rows!=='object'||Array.isArray(rows))throw Error('Invalid report history');
 for(const r of Object.values(rows))if(!r||![r.grossProfitCents,r.grossLossCents,r.netCents,r.settled].every(Number.isSafeInteger)||r.grossProfitCents<0||r.grossLossCents<0||r.settled<0||r.netCents!==r.grossProfitCents-r.grossLossCents)throw Error('Invalid report history');
 return rows;
}
function sumLedger(rows:Ledger):FinancialTotals{
 const values=Object.values(rows),grossProfitCents=values.reduce((s,r)=>s+r.grossProfitCents,0),grossLossCents=values.reduce((s,r)=>s+r.grossLossCents,0),settled=values.reduce((s,r)=>s+r.settled,0);
 if(![grossProfitCents,grossLossCents,settled].every(Number.isSafeInteger))throw Error('Financial total exceeds safe precision');
 return {grossProfitCents,grossLossCents,netCents:grossProfitCents-grossLossCents,settled};
}
export function readOverall(storage:Storage,scope:LedgerScope):FinancialTotals|null{
 try{return sumLedger(readLedger(storage,scope));}catch{return null;}
}
/** Overwrite each run's cumulative confirmed totals, never add the same snapshot twice. */
export function saveRunTotals(storage:Storage,scope:LedgerScope,runId:string,totals:FinancialTotals):FinancialTotals|null{
 try{
  const rows=readLedger(storage,scope),existing=rows[runId];
  if(existing&&existing.settled>totals.settled)return sumLedger(rows);
  if(totals.settled>0)rows[runId]=totals;
  const overall=sumLedger(rows);
  if(totals.settled>0)storage.setItem(key(scope),JSON.stringify(rows));
  return overall;
 }catch{return null;}
}
