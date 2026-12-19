import { SIGNAL_CONTRACTS, signalContractWins, scoreMarketSignals, rankQualifiedSignals, upperBinomialTail, isStrictBrokerSignal, type SignalScanConfig, type SignalQuote } from '../signal-scoring';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';
const now=100000;
const cfg:SignalScanConfig={sampleSize:500,contractKey:'even',currency:'USD',referenceStake:1,quoteSource:'broker',now,plannedMarkets:13};
const quote=(key='even',symbol='R_100',extra:Partial<SignalQuote>={}):SignalQuote=>({symbol,key,currency:'USD',stake:1,ask:1,payout:1.95,at:now-100,duration:1,source:'broker',...extra});
const ticks=(digits:number[],symbol='R_100'):AnalyzerTick[]=>digits.map((digit,i)=>{const epoch=1000+i*(symbol.startsWith('1HZ')?1:2);return {id:'history:'+symbol+':'+epoch+':'+(i+1),epoch,digit,quote:'1000.0'+digit};});
const alternating=(size:number,a=9,b=2)=>Array.from({length:size},(_,i)=>i%2?b:a);
const data=ticks(alternating(500));
describe('Signal Hub scoring — deterministic fixtures, no broker requests',()=>{
 it('covers all 40 legal one-tick contracts and strict barrier rules',()=>{
  expect(SIGNAL_CONTRACTS).toHaveLength(40);
  for(const c of SIGNAL_CONTRACTS){expect(Array.from({length:10},(_,d)=>signalContractWins(c.key,d)).filter(Boolean).length/10).toBeCloseTo(c.referenceRate);}
  expect(signalContractWins('over:4',4)).toBe(false);expect(signalContractWins('under:4',4)).toBe(false);
  expect(()=>signalContractWins('over:9',9)).toThrow();expect(()=>signalContractWins('even',10)).toThrow();
 });
 it('selects the preceding digit, not the winning digit, and validates separately',()=>{
  const r=scoreMarketSignals('R_100',data,{even:quote()},cfg);
  expect(r.status).toBe('qualified');expect(r.signal?.candidate.entryDigit).toBe(9);
  expect(r.selected?.discovery).toMatchObject({observations:150,wins:150,rate:1});
  expect(r.validation).toMatchObject({observations:100,wins:100,rate:1});
  expect(r.discoveryPairs+r.validationPairs).toBe(498);
  expect(r.signal?.estimatedRoi).toBeCloseTo(.95);expect(r.signal?.conservativeRoi).toBeGreaterThan(0);
  expect(r.adjustedP).toBeLessThan(.01);expect(r.signal?.strength).toBe('strong');
 });
 it('does not switch to an alternative after the discovery winner fails validation',()=>{
  const changed=ticks([...alternating(300),...alternating(200,9,3)]);
  const r=scoreMarketSignals('R_100',changed,{even:quote()},cfg);
  expect(r.selected?.entryDigit).toBe(9);expect(r.validation?.rate).toBe(0);expect(r.signal).toBeNull();
 });
 it('refuses spurious 100% conditional rates without evidence beyond unconditional outcomes',()=>{
  const r=scoreMarketSignals('R_100',ticks(Array(500).fill(2)),{even:quote()},cfg);
  expect(r.status).toBe('no-qualifying-signal');expect(r.signal).toBeNull();
 });
 it('refuses partial history, low observation counts, missing and stale quotes',()=>{
  expect(scoreMarketSignals('R_100',data.slice(0,499),{even:quote()},cfg).status).toBe('insufficient-data');
  expect(scoreMarketSignals('R_100',data,{even:quote()},{...cfg,minObservations:151}).signal).toBeNull();
  for(const q of [undefined,quote('even','R_100',{at:now-90000}),quote('even','R_25'),quote('odd'),quote('even','R_100',{source:'paper-model'}),quote('even','R_100',{currency:'EUR'}),quote('even','R_100',{at:now+1})]){
   expect(scoreMarketSignals('R_100',data,{even:q},cfg).signal).toBeNull();
  }
 });
 it('rejects duplicate, wrong-market, unordered and malformed observations',()=>{
  for(const bad of [[...data.slice(0,-1),data[0]],[{...data[0],id:'R_25:1000:1'},...data.slice(1)],[{...data[0],digit:5},...data.slice(1)],[data[1],data[0],...data.slice(2)]])
   expect(()=>scoreMarketSignals('R_100',bad,{even:quote()},cfg)).toThrow();
 });
 it('does not count missing-tick pairs as one-tick transitions',()=>{
  const missing=data.filter((_,i)=>i!==50);
  const extended=ticks(alternating(501));
  const withGap=extended.filter((_,i)=>i!==50);
  expect(missing).toHaveLength(499);
  const r=scoreMarketSignals('R_100',withGap,{even:quote()},cfg);
  expect(r.skippedPairs).toBe(1);expect(r.discoveryPairs+r.validationPairs).toBe(497);
  const irregular=data.map((t,i)=>({...t,epoch:1000+i*4,id:'R_100:'+(1000+i*4)+':'+(i+1)}));
  expect(scoreMarketSignals('R_100',irregular,{even:quote()},cfg).status).toBe('insufficient-data');
 });
 it('supports 2000 genuine 1-second ticks without changing analyzer limits',()=>{
  const r=scoreMarketSignals('1HZ25V',ticks(alternating(2000),'1HZ25V'),{even:quote('even','1HZ25V')},{...cfg,sampleSize:2000});
  expect(r.signal?.sampleSize).toBe(2000);expect(r.validation?.observations).toBe(400);
 });
 it('supports explicit entry and family filters and keeps rankings qualified-only',()=>{
  const qualified=scoreMarketSignals('R_100',data,{even:quote()},cfg);
  const rejected=scoreMarketSignals('R_25',ticks(alternating(500),'R_25'),{even:quote('even','R_25')},{...cfg,entryDigit:2});
  expect(rejected.signal).toBeNull();expect(rankQualifiedSignals([rejected,qualified]).map(s=>s.symbol)).toEqual(['R_100']);
  expect(()=>rankQualifiedSignals([qualified,qualified])).toThrow();
  expect(()=>scoreMarketSignals('R_100',data,{even:quote()},{...cfg,family:'matches'})).toThrow();
  expect(()=>scoreMarketSignals('R_100',data,{even:quote()},{...cfg,plannedMarkets:0})).toThrow();
 });
 it('uses corrected binomial evidence and never treats it as a future win probability',()=>{
  expect(upperBinomialTail(10,10,.5)).toBeCloseTo(1/1024);
  expect(upperBinomialTail(3,4,.5)).toBeCloseTo(5/16);
  expect(upperBinomialTail(1,10,.9)).toBe(1);
  const single=scoreMarketSignals('R_100',data,{even:quote()},{...cfg,plannedMarkets:1});
  const many=scoreMarketSignals('R_100',data,{even:quote()},cfg);
  expect(many.adjustedP).toBeCloseTo(single.adjustedP!*13,25);
  expect(many.signal!.conservativeRoi).toBeLessThan(single.signal!.conservativeRoi);
 });
});

describe('Discovery modes preserve out-of-sample honesty',()=>{
 const pattern=(values:number[])=>ticks(Array.from({length:500},(_,i)=>values[i%values.length]));
 const weak=pattern([9,2,9,2,9,2,9,3,9,3]);
 const negative=pattern([9,2,9,3,9,3,9,3,9,3]);
 const settings={...cfg,entryDigit:9,minStrength:'any' as const};
 it('retains strict gating while balanced can show weak positive historical ROI',()=>{
  const strict=scoreMarketSignals('R_100',weak,{even:quote()},{...settings,discoveryMode:'strict'});
  const balanced=scoreMarketSignals('R_100',weak,{even:quote()},{...settings,discoveryMode:'balanced'});
  expect(strict.signal).toBeNull();
  expect(balanced.signal).toMatchObject({discoveryMode:'balanced',strictValidated:false,strength:'weak'});
  expect(balanced.signal!.estimatedRoi).toBeGreaterThan(0);expect(balanced.signal!.conservativeRoi).toBeLessThan(0);expect(isStrictBrokerSignal(balanced.signal!)).toBe(false);
 });
 it('allows negative historical ROI only in exploratory mode and preserves the signed value',()=>{
  expect(scoreMarketSignals('R_100',negative,{even:quote()},{...settings,discoveryMode:'balanced'}).signal).toBeNull();
  const r=scoreMarketSignals('R_100',negative,{even:quote()},{...settings,discoveryMode:'exploratory'});
  expect(r.signal).toMatchObject({discoveryMode:'exploratory',strength:'weak',strictValidated:false});
  expect(r.signal!.estimatedRoi).toBeLessThan(0);expect(isStrictBrokerSignal(r.signal!)).toBe(false);
 });
 it('does not substitute stale or missing quotes, fabricate data, or bypass explicit evidence thresholds',()=>{
  for(const discoveryMode of ['balanced','exploratory'] as const){
   expect(scoreMarketSignals('R_100',weak,{}, {...settings,discoveryMode}).signal).toBeNull();
   expect(scoreMarketSignals('R_100',weak,{even:quote('even','R_100',{at:now-90000})},{...settings,discoveryMode}).signal).toBeNull();
   expect(scoreMarketSignals('R_100',weak,{even:quote()},{...settings,discoveryMode,minStrength:'strong'}).signal).toBeNull();
   expect(scoreMarketSignals('R_100',weak.slice(1),{even:quote()},{...settings,discoveryMode}).status).toBe('insufficient-data');
  }
 });
 it('never arms broker trading from a relaxed mode, even if its historical evidence passes strict criteria',()=>{
  const strict=scoreMarketSignals('R_100',data,{even:quote()},{...settings,discoveryMode:'strict'}).signal!;
  const relaxed=scoreMarketSignals('R_100',data,{even:quote()},{...settings,discoveryMode:'balanced'}).signal!;
  expect(isStrictBrokerSignal(strict)).toBe(true);expect(relaxed.strictValidated).toBe(true);expect(isStrictBrokerSignal(relaxed)).toBe(false);
 });
});
