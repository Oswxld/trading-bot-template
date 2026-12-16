import {ExecutionDiagnostics,type DiagnosticSnapshot} from '../execution-diagnostics';
import {compareExecution,comparisonJson} from '../execution-comparison';
import type {AnalyzerTick} from '../../../features/digit-analyzer/types/digit-analyzer.types';
import type {Forecast} from '../prediction-engine';
const tick=(epoch:number,digit:number):AnalyzerTick=>({id:'R_100:'+epoch,epoch,digit,quote:'1000.0'+digit});
const forecast=(t:AnalyzerTick):Forecast=>({symbol:'R_100',model:'ensemble',digits:[1,2,3],sourceId:t.id,sourceEpoch:t.epoch,scores:Array(10).fill(.1)});
function fixture(count=8){
 const d=new ExecutionDiagnostics('R_100','ensemble',1,1000);
 for(let i=0;i<count;i++){
  const t=tick(100+2*i,i===1?2:9),at=i*2000;
  d.observe(t,at);
  d.record(t,forecast(t),{receivedAt:at,predictionMs:2},i===0?'attempted':'busy-settlement');
 }
 d.observe(tick(100+2*count,9),count*2000);
 return d.snapshot();
}
function lateLoss(s:DiagnosticSnapshot){
 const r=s.rows[0];
 Object.assign(r,{brokerLegs:[1,2,3].map(digit=>({digit,status:'lost',profitCents:-35})),profitCents:-105,settledAtMonotonic:10001,exitEpochs:[110,110,110],audit:'off-target',buyOutcomes:['confirmed','confirmed','confirmed']});
 return s;
}
describe('read-only local execution comparison',()=>{
 it('uses the same window, never labels shadow intentions as broker purchases, and applies delayed corrections prospectively',()=>{
  const s=lateLoss(fixture());
  const c=compareExecution(s);
  expect(c).toMatchObject({eligible:8,confirmedAttempts:1,confirmedPurchases:3,shadowIntents:8,additionalIntents:7,shadowObserved:8,shadowUnverified:7,comparableRounds:1,falseWin:1,falseLoss:0,legConflicts:1,tickConflicts:1,lateCorrections:1,maxDelayTicks:4,netCorrection:-315});
  expect(c.decisions[4].debtAtDecision).toBe(315);
  expect(c.decisions[5].debtAtDecision).toBe(525);
  expect(c.decisions[6].debtAtDecision).toBe(630);
  expect(c.modeledDebt).toBe(840);
  expect(compareExecution(s)).toEqual(c);
  expect(JSON.parse(comparisonJson(s)).assumptions.shadowOnly).toBe(true);
 });
 it('does not treat an early broker confirmation as a late correction',()=>{
  const s=lateLoss(fixture());
  s.rows[0].settledAtMonotonic=1000;
  const c=compareExecution(s);
  expect(c.lateCorrections).toBe(0);expect(c.falseWin).toBe(1);
  expect(c.decisions[1].debtAtDecision).toBe(105);
 });
 it('excludes ambiguous outcomes and never claims cooldown or stale ticks as local intentions',()=>{
  const s=fixture();
  Object.assign(s.rows[1],{status:'cooldown'});Object.assign(s.rows[2],{status:'stale'});s.rows[3].ambiguous=true;
  const c=compareExecution(s);expect(c.shadowIntents).toBe(6);expect(c.shadowMissing).toBe(1);expect(c.comparableRounds).toBe(0);
 });
 it('replays the full 100-observation shadow window without a pending-round cap',()=>{
  const s=fixture(100);
  const c=compareExecution(s);
  expect(c.shadowIntents).toBe(100);expect(c.shadowUnverified).toBe(100);expect(c.confirmedPurchases).toBe(0);
 });
});
