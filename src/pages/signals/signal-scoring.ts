import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';
import { countDigitFrequencies } from '../../features/digit-analyzer/services/digit-frequency';

export const SIGNAL_SAMPLE_SIZES=[500,1000,2000] as const;
export type SignalSampleSize=typeof SIGNAL_SAMPLE_SIZES[number];
export type DiscoveryMode='strict'|'balanced'|'exploratory';
export type EvidenceStrength='weak'|'moderate'|'strong';
export type EvidenceFilter='any'|'moderate'|'strong';
export type SignalFamily='over-under'|'parity'|'matches';
export type SignalType='DIGITOVER'|'DIGITUNDER'|'DIGITEVEN'|'DIGITODD'|'DIGITMATCH'|'DIGITDIFF';
export type SignalContract=Readonly<{key:string;family:SignalFamily;type:SignalType;barrier:number|null;label:string;referenceRate:number}>;
const contract=(key:string,family:SignalFamily,type:SignalType,barrier:number|null,label:string,referenceRate:number):SignalContract=>Object.freeze({key,family,type,barrier,label,referenceRate});
export const SIGNAL_CONTRACTS:readonly SignalContract[]=Object.freeze([
 ...Array.from({length:9},(_,d)=>contract('over:'+d,'over-under','DIGITOVER',d,'Over '+d,(9-d)/10)),
 ...Array.from({length:9},(_,i)=>contract('under:'+(i+1),'over-under','DIGITUNDER',i+1,'Under '+(i+1),(i+1)/10)),
 contract('even','parity','DIGITEVEN',null,'Even',.5),contract('odd','parity','DIGITODD',null,'Odd',.5),
 ...Array.from({length:10},(_,d)=>contract('match:'+d,'matches','DIGITMATCH',d,'Matches '+d,.1)),
 ...Array.from({length:10},(_,d)=>contract('differ:'+d,'matches','DIGITDIFF',d,'Differs '+d,.9))
]);
const byKey=new Map(SIGNAL_CONTRACTS.map(c=>[c.key,c]));
export function signalContractWins(key:string,digit:number):boolean{
 const c=byKey.get(key);
 if(!c||!Number.isInteger(digit)||digit<0||digit>9)throw Error('Invalid digit contract outcome');
 switch(c.type){
  case 'DIGITOVER':return digit>c.barrier!;
  case 'DIGITUNDER':return digit<c.barrier!;
  case 'DIGITEVEN':return digit%2===0;
  case 'DIGITODD':return digit%2===1;
  case 'DIGITMATCH':return digit===c.barrier;
  case 'DIGITDIFF':return digit!==c.barrier;
 }
}
export const SIGNAL_QUOTE_TTL_MS=90000;
export const SIGNAL_MIN_DISCOVERY=20;
export const SIGNAL_MIN_VALIDATION=15;
export const SIGNAL_FAMILY_ALPHA=.05;
export type SignalQuote=Readonly<{symbol:string;key:string;currency:string;stake:number;ask:number;payout:number;at:number;duration:1;source:'broker'|'paper-model'}>;
export type SignalScanConfig=Readonly<{
 sampleSize:SignalSampleSize;family?:SignalFamily;contractKey?:string;entryDigit?:number;
 currency:string;referenceStake:number;quoteSource:SignalQuote['source'];now:number;
 /** Number of markets in this predeclared scan, not the number that pass. */
 plannedMarkets:number;minObservations?:number;minStrength?:EvidenceFilter;discoveryMode?:DiscoveryMode;
}>;
export type TransitionEvidence=Readonly<{observations:number;wins:number;rate:number|null;unconditionalRate:number|null}>;
export type SignalCandidate=Readonly<{
 contract:SignalContract;entryDigit:number;discovery:TransitionEvidence;quote:SignalQuote|null;
 breakEven:number|null;discoveryRoi:number|null;discoveryLowerRoi:number|null;
}>;
export type ValidatedSignal=Readonly<{
 symbol:string;candidate:SignalCandidate;validation:TransitionEvidence;estimatedRoi:number;conservativeRoi:number;
 adjustedP:number;strength:EvidenceStrength;discoveryMode:DiscoveryMode;strictValidated:boolean;sampleSize:SignalSampleSize;lastTickId:string;lastTickEpoch:number;
 evaluatedAt:number;quoteExpiresAt:number;
}>;
export type SignalScanResult=Readonly<{
 symbol:string;status:'insufficient-data'|'no-qualifying-signal'|'qualified';
 reason:string;sampleSize:number;frequencies:readonly number[];discoveryPairs:number;validationPairs:number;
 skippedPairs:number;quotedContracts:number;requestedContracts:number;candidates:readonly SignalCandidate[];
 selected:SignalCandidate|null;validation:TransitionEvidence|null;adjustedP:number|null;signal:ValidatedSignal|null;
}>;
const isMarket=(s:string)=>/^R_(10|25|50|75|100)$/.test(s)||/^1HZ\d+V$/.test(s);
const cadence=(s:string)=>s.startsWith('1HZ')?1:2;
const safeInt=(n:number)=>Number.isSafeInteger(n);
function validate(symbol:string,ticks:readonly AnalyzerTick[],c:SignalScanConfig){
 if(!isMarket(symbol)||!SIGNAL_SAMPLE_SIZES.includes(c.sampleSize)||!Number.isFinite(c.now)||c.now<0||
    !safeInt(c.plannedMarkets)||c.plannedMarkets<1||c.plannedMarkets>64||
    !Number.isFinite(c.referenceStake)||c.referenceStake<=0||c.referenceStake>1000||!/^[A-Z0-9]{2,12}$/.test(c.currency)||
    !['broker','paper-model'].includes(c.quoteSource)||
    (c.family!==undefined&&!['over-under','parity','matches'].includes(c.family))||
    (c.minStrength!==undefined&&!['any','moderate','strong'].includes(c.minStrength))||
    (c.discoveryMode!==undefined&&!['strict','balanced','exploratory'].includes(c.discoveryMode))||
    (c.entryDigit!==undefined&&(!safeInt(c.entryDigit)||c.entryDigit<0||c.entryDigit>9))||
    (c.minObservations!==undefined&&(!safeInt(c.minObservations)||c.minObservations<1||c.minObservations>2000)))throw Error('Invalid signal scan configuration');
 if(c.contractKey!==undefined&&(!byKey.has(c.contractKey)||(c.family&&byKey.get(c.contractKey)?.family!==c.family)))throw Error('Invalid signal contract filter');
 countDigitFrequencies(ticks);
 const seen=new Set<string>();let last=0;
 for(const t of ticks){
  const prefix=t.id?.startsWith('history:')?'history:'+symbol+':':symbol+':';
  const identity=typeof t.id==='string'&&t.id.startsWith(prefix)?/^(\d+):(\d+)$/.exec(t.id.slice(prefix.length)):null;
  if(!identity||Number(identity[1])!==t.epoch||!safeInt(Number(identity[2]))||Number(identity[2])<1||
     !safeInt(t.epoch)||t.epoch<=0||t.epoch<=last||seen.has(t.id))throw Error('Signal history must be unique, chronological and single-market');
  seen.add(t.id);last=t.epoch;
 }
}
type Matrix={rows:number[][];outcomes:number[];pairs:number;skipped:number};
function matrix(ticks:readonly AnalyzerTick[],step:number):Matrix{
 const rows=Array.from({length:10},()=>Array(10).fill(0) as number[]),outcomes=Array(10).fill(0) as number[];
 let pairs=0,skipped=0;
 for(let i=1;i<ticks.length;i++){
  if(ticks[i].epoch-ticks[i-1].epoch!==step){skipped++;continue;}
  const entry=ticks[i-1].digit,next=ticks[i].digit;
  rows[entry][next]++;outcomes[next]++;pairs++;
 }
 return {rows,outcomes,pairs,skipped};
}
function evidence(m:Matrix,c:SignalContract,entry:number):TransitionEvidence{
 const row=m.rows[entry],observations=row.reduce((a,b)=>a+b,0);
 const won=(counts:readonly number[])=>counts.reduce((n,count,d)=>n+(signalContractWins(c.key,d)?count:0),0);
 const wins=won(row);
 return {observations,wins,rate:observations?wins/observations:null,unconditionalRate:m.pairs?won(m.outcomes)/m.pairs:null};
}
export function quoteFor(symbol:string,key:string,q:SignalQuote|undefined,c:SignalScanConfig):SignalQuote|null{
 if(!q||q.symbol!==symbol||q.key!==key||q.currency!==c.currency||q.source!==c.quoteSource||
    q.duration!==1||q.stake!==c.referenceStake||!Number.isFinite(q.at)||q.at<0||q.at>c.now||c.now-q.at>=SIGNAL_QUOTE_TTL_MS||
    !Number.isFinite(q.ask)||q.ask<=0||q.ask>q.stake||!Number.isFinite(q.payout)||q.payout<=q.ask||!Number.isFinite(q.payout/q.ask))return null;
 // Reconstruct the read-only data, never retain an executable proposal id.
 return {symbol,key,currency:q.currency,source:q.source,stake:q.stake,ask:q.ask,payout:q.payout,at:q.at,duration:1};
}
function wilsonLower(k:number,n:number):number{
 if(!n)return 0;const p=k/n,z=1.645,z2=z*z;
 return Math.max(0,(p+z2/(2*n)-z*Math.sqrt(p*(1-p)/n+z2/(4*n*n)))/(1+z2/n));
}
/** Conservative one-sided binomial tail under the independent Bernoulli null.
 * Return 1 at/below the null mean (cannot qualify); above the mean sum in log
 * space to avoid loss of precision for high payout break-even probabilities. */
export function upperBinomialTail(k:number,n:number,p:number):number{
 if(!safeInt(k)||!safeInt(n)||k<0||n<1||k>n||!Number.isFinite(p)||p<0||p>1)throw Error('Invalid binomial input');
 if(k===0||p===1||k<=n*p)return 1;
 if(p===0)return 0;
 let logChoose=0;
 for(let i=1;i<=k;i++)logChoose+=Math.log(n-i+1)-Math.log(i);
 let logTerm=logChoose+k*Math.log(p)+(n-k)*Math.log1p(-p),sum=Math.exp(logTerm);
 for(let i=k;i<n;i++){logTerm+=Math.log(n-i)-Math.log(i+1)+Math.log(p)-Math.log1p(-p);sum+=Math.exp(logTerm);}
 return Math.min(1,sum);
}
function lowerBound(k:number,n:number,alpha:number):number{
 if(!k||!n)return 0;
 let lo=0,hi=k/n;
 for(let i=0;i<48;i++){const mid=(lo+hi)/2;if(upperBinomialTail(k,n,mid)<=alpha)lo=mid;else hi=mid;}
 return lo;
}
const entries=Array.from({length:10},(_,d)=>d);
/** One discovery winner per market, frozen BEFORE looking at validation.
 * The held-out 40% is never used to pick alternatives. Bonferroni across the
 * predeclared markets in a scan; repeated/overlapping scans are not corrected.
 * These are historical diagnostics, not calibrated future probabilities:
 * dependence, regime shifts, selection across repeated scans and execution
 * latency can invalidate the null assumptions. No trading side effects. */
export function scoreMarketSignals(symbol:string,ticks:readonly AnalyzerTick[],quotes:Readonly<Record<string,SignalQuote|undefined>>,c:SignalScanConfig):SignalScanResult{
 validate(symbol,ticks,c);
 const sample=ticks.slice(-c.sampleSize),frequency=countDigitFrequencies(sample);
 const frequencies=frequency.counts.map(n=>sample.length?n/sample.length:0);
 const contracts=SIGNAL_CONTRACTS.filter(x=>(!c.family||x.family===c.family)&&(!c.contractKey||x.key===c.contractKey));
 const validQuotes=new Map(contracts.map(x=>[x.key,quoteFor(symbol,x.key,quotes[x.key],c)]));
 const base={symbol,sampleSize:sample.length,frequencies,discoveryPairs:0,validationPairs:0,skippedPairs:0,requestedContracts:contracts.length,quotedContracts:[...validQuotes.values()].filter(Boolean).length,candidates:[] as SignalCandidate[],selected:null,validation:null,adjustedP:null,signal:null};
 if(sample.length!==c.sampleSize)return {...base,status:'insufficient-data',reason:'Waiting for a complete historical sample'};
 const split=Math.floor(sample.length*.6),train=matrix(sample.slice(0,split),cadence(symbol)),holdout=matrix(sample.slice(split),cadence(symbol));
 const coverage={...base,discoveryPairs:train.pairs,validationPairs:holdout.pairs,skippedPairs:train.skipped+holdout.skipped};
 if(train.pairs<(split-1)*.9||holdout.pairs<(sample.length-split-1)*.9)return {...coverage,status:'insufficient-data',reason:'Too many missing or irregular tick transitions'};
 const candidates=contracts.flatMap(x=>(c.entryDigit===undefined?entries:[c.entryDigit]).map(entryDigit=>{
  const discovery=evidence(train,x,entryDigit),quote=validQuotes.get(x.key)??null,m=quote?quote.payout/quote.ask:null;
  return {contract:x,entryDigit,discovery,quote,breakEven:quote?quote.ask/quote.payout:null,
   discoveryRoi:m!==null&&discovery.rate!==null?discovery.rate*m-1:null,
   discoveryLowerRoi:m!==null&&discovery.observations?wilsonLower(discovery.wins,discovery.observations)*m-1:null};
 })).sort((a,b)=>(b.discoveryLowerRoi??-Infinity)-(a.discoveryLowerRoi??-Infinity)||
  (b.discovery.rate??-1)-(a.discovery.rate??-1)||b.discovery.observations-a.discovery.observations||a.contract.key.localeCompare(b.contract.key)||a.entryDigit-b.entryDigit);
 const found={...coverage,candidates};
 const mode=c.discoveryMode??'strict';
 const minTrain=Math.max(mode==='exploratory'?5:SIGNAL_MIN_DISCOVERY,c.minObservations??0);
 const minTest=Math.max(mode==='strict'?SIGNAL_MIN_VALIDATION:mode==='balanced'?10:5,c.minObservations??0);
 const strictDiscovery=(x:SignalCandidate)=>x.discovery.observations>=Math.max(SIGNAL_MIN_DISCOVERY,c.minObservations??0)&&x.discovery.rate!==null&&x.discovery.rate>Math.max(x.contract.referenceRate,x.discovery.unconditionalRate??1,x.breakEven??1)&&(x.discoveryLowerRoi??-1)>0;
 // Select one candidate on discovery alone. Do not hunt through holdout
 // failures for a more flattering alternative in any discovery mode.
 const selected=candidates.find(x=>x.quote&&x.discovery.observations>=minTrain&&x.discovery.rate!==null&&
  (mode==='strict'?strictDiscovery(x):mode==='balanced'?(x.discoveryRoi??-1)>0:true))??null;
 if(!selected)return {...found,status:'no-qualifying-signal',reason:base.quotedContracts?'No discovery candidate meets the evidence and payout thresholds':'Fresh matching payout quotes unavailable'};
 const validation=evidence(holdout,selected.contract,selected.entryDigit),checked={...found,selected,validation};
 if(validation.observations<minTest||validation.rate===null)return {...checked,status:'no-qualifying-signal',reason:'Insufficient independent validation observations'};
 const nullRate=Math.max(selected.contract.referenceRate,selected.breakEven!);
 const adjustedP=Math.min(1,upperBinomialTail(validation.wins,validation.observations,nullRate)*c.plannedMarkets);
 const alpha=SIGNAL_FAMILY_ALPHA/c.plannedMarkets;
 const quote=selected.quote!,m=quote.payout/quote.ask,estimatedRoi=validation.rate*m-1;
 const conservativeRoi=lowerBound(validation.wins,validation.observations,alpha)*m-1;
 const strictValidated=strictDiscovery(selected)&&validation.observations>=Math.max(SIGNAL_MIN_VALIDATION,c.minObservations??0)&&adjustedP<=SIGNAL_FAMILY_ALPHA&&conservativeRoi>0&&validation.rate>(validation.unconditionalRate??1);
 const strength:EvidenceStrength=strictValidated?(adjustedP<=.01?'strong':'moderate'):'weak';
 if((mode==='strict'&&!strictValidated)||(mode==='balanced'&&estimatedRoi<=0)||
    (c.minStrength==='strong'&&strength!=='strong')||(c.minStrength==='moderate'&&strength==='weak'))return {...checked,adjustedP,status:'no-qualifying-signal',reason:mode==='strict'?'Discovery candidate did not pass held-out validation':mode==='balanced'&&estimatedRoi<=0?'Discovery winner has non-positive held-out ROI; no balanced setup':'Candidate did not meet the selected evidence filter'};
 const last=sample[sample.length-1];
 return {...checked,adjustedP,status:'qualified',reason:mode==='strict'?'Historical candidate passed strict validation gates; no guaranteed edge':mode==='balanced'?'Positive observed ROI in discovery and holdout; paper setup, not proof of an edge':'Exploratory paper setup; historical performance may be negative and is not predictive evidence',
  signal:{symbol,candidate:selected,validation,estimatedRoi,conservativeRoi,adjustedP,strength,discoveryMode:mode,strictValidated,sampleSize:c.sampleSize,lastTickId:last.id,lastTickEpoch:last.epoch,evaluatedAt:c.now,quoteExpiresAt:quote.at+SIGNAL_QUOTE_TTL_MS}};
}
/** Penalize discovery/holdout inconsistency on relaxed rankings. This is
 * a descriptive ordering metric, not a calibrated future return. */
export function signalRankingScore(s:ValidatedSignal){
 if(s.discoveryMode==='strict')return s.conservativeRoi;
 const ratio=s.candidate.quote?s.candidate.quote.payout/s.candidate.quote.ask:1;
 return s.conservativeRoi-Math.abs((s.candidate.discovery.rate??0)-(s.validation.rate??0))*ratio;
}
export function isStrictBrokerSignal(s:ValidatedSignal){return s.discoveryMode==='strict'&&s.strictValidated===true;}
export function rankQualifiedSignals(results:readonly SignalScanResult[]):ValidatedSignal[]{
 const symbols=new Set<string>();
 for(const r of results){if(symbols.has(r.symbol))throw Error('Duplicate market in signal rankings');symbols.add(r.symbol);}
 return results.flatMap(r=>r.status==='qualified'&&r.signal?[r.signal]:[]).sort((a,b)=>signalRankingScore(b)-signalRankingScore(a)||a.adjustedP-b.adjustedP||b.validation.observations-a.validation.observations||a.symbol.localeCompare(b.symbol));
}
