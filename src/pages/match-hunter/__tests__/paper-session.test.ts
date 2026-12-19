import { PaperSession } from '../paper-session';
import type { Forecast, PredictionFrame } from '../prediction-engine';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';
const tick=(i:number,digit:number):AnalyzerTick=>({id:'R_100:'+i,epoch:i,digit,quote:'123.4'+digit});
const forecast=(t:AnalyzerTick):Forecast=>({symbol:'R_100',model:'ensemble',sourceId:t.id,sourceEpoch:t.epoch,digits:[0,1,2],scores:Array(10).fill(.1)});
const frame=(t:AnalyzerTick,previous?:Forecast):PredictionFrame=>({upcoming:forecast(t),evaluated:previous?{forecast:previous,outcomeId:t.id,actual:t.digit,hit:previous.digits.includes(t.digit)}:null});
const config={symbol:'R_100',model:'ensemble' as const,stakeCents:100,maxRounds:2};
describe('fixed stake paper ledger',()=>{
 it('arms a fresh forecast and settles one hit and one miss exactly once',()=>{
  const p=new PaperSession();p.start(config);
  const a=tick(100,3),b=tick(102,1),c=tick(104,8);
  expect(p.accept(a,frame(a)).wins).toBe(0);
  expect(p.accept(b,frame(b,forecast(a))).profitCents).toBe(600);
  expect(p.accept(b,frame(b,forecast(a))).wins).toBe(1);
  const end=p.accept(c,frame(c,forecast(b)));
  expect(end.profitCents).toBe(300);expect(end.balanceCents).toBe(100300);expect(end.running).toBe(false);expect(end.drawdownCents).toBe(300);
 });
 it('voids an unverified interval and cancels the pending round on stop',()=>{
  const p=new PaperSession();p.start(config);
  const a=tick(100,3),b=tick(106,1);p.accept(a,frame(a));
  expect(p.accept(b,frame(b)).voided).toBe(1);
  const end=p.stop();expect(end.voided).toBe(2);expect(end.profitCents).toBe(0);expect(end.pending).toBeNull();
 });
 it('does not arm when exposure or stop-loss protection would be exceeded',()=>{
  const a=tick(100,3);
  for(const limits of [{lossCents:299},{exposureCents:299},{maxStakeCents:99},{minBalanceCents:99900}]){
   const p=new PaperSession();p.start({...config,...limits});
   const state=p.accept(a,frame(a));expect(state.running).toBe(false);expect(state.pending).toBeNull();
  }
 });
 it('rejects invalid amounts and unbounded rounds',()=>{
  const p=new PaperSession();expect(()=>p.start({...config,stakeCents:0})).toThrow();expect(()=>p.start({...config,maxRounds:2001})).toThrow();
 });
});
