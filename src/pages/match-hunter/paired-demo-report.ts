import type {DiagnosticSnapshot} from './execution-diagnostics';
import type {LocalDemoReport} from './local-demo-session';
import {DIAGNOSTIC_STAKE_CENTS,DIAGNOSTIC_TICKS} from './execution-diagnostics';

export type PairedRow={sourceEpoch:number;sourceQuote:string;targetEpoch:number;targetQuote:string|null;digits:number[];attempted:boolean;observedDigit:number|null;ambiguous:boolean;status:string;purchases:number;confirmed:number;profitCents:number|null;audit:string};
export type PairedReport={schema:'match-hunter-paired-v1';engine:'A'|'B';symbol:string;model:string;sampleSize:number|null;stakeCents:number;complete:boolean;rows:PairedRow[]};
export function pairedA(snapshot:DiagnosticSnapshot,complete:boolean):PairedReport{
 return {schema:'match-hunter-paired-v1',engine:'A',symbol:snapshot.symbol,model:snapshot.model,sampleSize:snapshot.sampleSize,stakeCents:DIAGNOSTIC_STAKE_CENTS,complete,rows:snapshot.rows.filter(r=>r.digits.length===3).map(r=>({sourceEpoch:r.sourceEpoch,sourceQuote:r.sourceQuote,targetEpoch:r.targetEpoch,targetQuote:r.targetQuote,digits:[...r.digits],attempted:r.status==='attempted',observedDigit:r.observedDigit,ambiguous:r.ambiguous,status:r.status,purchases:r.buyOutcomes.filter(v=>v==='confirmed').length,confirmed:r.brokerLegs.length,profitCents:r.brokerLegs.length===3?r.profitCents:null,audit:r.audit}))};
}
export function pairedB(report:LocalDemoReport):PairedReport{
 if(report.normalRun||report.recoveryEnabled)throw Error('Paired fixed-stake comparison excludes normal runs and recovery experiments');
 return {schema:'match-hunter-paired-v1',engine:'B',symbol:report.symbol,model:report.model,sampleSize:report.sampleSize,stakeCents:DIAGNOSTIC_STAKE_CENTS,complete:!report.running,rows:report.opportunities.map(r=>({...r,digits:[...r.digits]}))};
}
const quote=(x:unknown):x is string=>typeof x==='string'&&x.length<=80&&/^-?\d+(?:\.\d+)?$/.test(x);
const canonical=(q:string)=>{const [whole,frac='']=q.split('.');return whole.replace(/^(-?)0+(?=\d)/,'$1')+'.'+frac.replace(/0+$/,'');};
const epoch=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=3;
const digit=(x:unknown):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=9;
export function parsePairedReport(text:string,engine:'A'|'B'):PairedReport{
 if(text.length>500000)throw Error('Report too large');
 const p=JSON.parse(text) as PairedReport;
 if(!p||p.schema!=='match-hunter-paired-v1'||p.engine!==engine||typeof p.symbol!=='string'||!p.symbol||p.symbol.length>80||!['ensemble','frequency','mean'].includes(p.model)||!(p.sampleSize===null||p.sampleSize===500||p.sampleSize===1000)||p.stakeCents!==DIAGNOSTIC_STAKE_CENTS||typeof p.complete!=='boolean'||!Array.isArray(p.rows)||p.rows.length>DIAGNOSTIC_TICKS)throw Error('Invalid or incompatible fixed-stake report');
 for(const r of p.rows){
  if(!r||!epoch(r.sourceEpoch)||!epoch(r.targetEpoch)||r.targetEpoch<=r.sourceEpoch||!quote(r.sourceQuote)||!(r.targetQuote===null||quote(r.targetQuote))||!Array.isArray(r.digits)||r.digits.length!==3||!r.digits.every(digit)||new Set(r.digits).size!==3||typeof r.attempted!=='boolean'||typeof r.ambiguous!=='boolean'||!(r.observedDigit===null||digit(r.observedDigit))||!count(r.purchases)||!count(r.confirmed)||r.confirmed>r.purchases||(!r.attempted&&(r.purchases!==0||r.confirmed!==0))||!(r.profitCents===null||Number.isSafeInteger(r.profitCents)&&r.confirmed===3)||typeof r.status!=='string'||r.status.length>80||typeof r.audit!=='string'||r.audit.length>80)throw Error('Invalid tick evidence in report');
 }
 return p;
}
export function comparePaired(a:PairedReport,b:PairedReport){
 if(a.engine!=='A'||b.engine!=='B'||a.symbol!==b.symbol||a.model!==b.model||a.sampleSize!==b.sampleSize||a.stakeCents!==b.stakeCents)throw Error('Reports must use identical market, model, sample size and fixed stake');
 const group=(rows:PairedRow[])=>{const m=new Map<number,PairedRow[]>();for(const r of rows)m.set(r.sourceEpoch,[...(m.get(r.sourceEpoch)??[]),r]);return m;};
 const am=group(a.rows),bm=group(b.rows);
 let overlapping=0,ambiguousSource=0,differentSource=0,differentForecast=0,matched=0,both=0,onlyA=0,onlyB=0,neither=0,knownHits=0,missedA=0,missedB=0,unknownTargets=0,divergentTargets=0,aPurchases=0,bPurchases=0,aConfirmed=0,bConfirmed=0;
 const rows:{sourceEpoch:number;aStatus:string;bStatus:string;target:'hit'|'miss'|'unknown';aPurchases:number;bPurchases:number}[]=[];
 for(const [e,ar] of am){
  const br=bm.get(e);if(!br)continue;overlapping++;
  if(ar.length!==1||br.length!==1){ambiguousSource++;continue;}
  const x=ar[0],y=br[0];
  if(canonical(x.sourceQuote)!==canonical(y.sourceQuote)){differentSource++;continue;}
  if(x.targetEpoch!==y.targetEpoch||[...x.digits].sort().join(',')!==[...y.digits].sort().join(',')){differentForecast++;continue;}
  matched++;
  if(x.attempted&&y.attempted)both++;else if(x.attempted)onlyA++;else if(y.attempted)onlyB++;else neither++;
  aPurchases+=x.purchases;bPurchases+=y.purchases;aConfirmed+=x.confirmed;bConfirmed+=y.confirmed;
  let target:'hit'|'miss'|'unknown'='unknown';
  if(x.ambiguous||y.ambiguous||x.observedDigit===null||y.observedDigit===null||x.targetQuote===null||y.targetQuote===null)unknownTargets++;
  else if(x.observedDigit!==y.observedDigit||canonical(x.targetQuote)!==canonical(y.targetQuote)){divergentTargets++;unknownTargets++;}
  else {const hit=x.digits.includes(x.observedDigit);target=hit?'hit':'miss';if(hit){knownHits++;if(!x.attempted)missedA++;if(!y.attempted)missedB++;}}
  rows.push({sourceEpoch:e,aStatus:x.status,bStatus:y.status,target,aPurchases:x.purchases,bPurchases:y.purchases});
 }
 return {overlapping,ambiguousSource,differentSource,differentForecast,matched,both,onlyA,onlyB,neither,knownHits,missedA,missedB,unknownTargets,divergentTargets,aPurchases,bPurchases,aConfirmed,bConfirmed,partial:!a.complete||!b.complete,rows};
}
export function downloadPaired(report:PairedReport){
 const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download='match-hunter-paired-'+report.engine+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
