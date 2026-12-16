import {ExecutionDiagnostics,diagnosticSummary,diagnosticCsv,DIAGNOSTIC_TICKS,percentile} from '../execution-diagnostics';
import type {AnalyzerTick} from '../../../features/digit-analyzer/types/digit-analyzer.types';
import type {Forecast} from '../prediction-engine';
import type {LegResult} from '../round-settlement';
const tick=(epoch:number,digit:number):AnalyzerTick=>({id:'R_100:'+epoch,epoch,digit,quote:'1000.0'+digit});
const forecast=(t:AnalyzerTick):Forecast=>({symbol:'R_100',model:'ensemble',digits:[1,2,3],sourceId:t.id,sourceEpoch:t.epoch,scores:Array(10).fill(.1)});
const legs:LegResult[]=[1,2,3].map(digit=>({digit,state:'settled',leg:{digit,contractId:String(digit),accountId:'fixture',symbol:'R_100',priceCents:35,profitCents:digit===2?280:-35,exitEpoch:102,exitSpot:'1000.02',status:digit===2?'won':'lost'}}));
describe('execution baseline recording',()=>{
 it('separates purchase, settlement and engine-ready timing from prediction misses',()=>{
  const d=new ExecutionDiagnostics('R_100','ensemble',1,1000),t=tick(100,9);
  const row=d.record(t,forecast(t),{receivedAt:10,predictionMs:3},'not-attempted');
  d.begin(row,20);d.reply(0,40,'confirmed');d.reply(1,50,'confirmed');d.reply(2,60,'confirmed');d.settling();
  const target=tick(102,2);d.observe(target,2000);
  d.record(target,forecast(target),{receivedAt:2000,predictionMs:4},d.busyStatus);
  d.settled(legs,'synchronized',210,2050);d.finish(2060,'',true);
  d.observe(tick(104,3),4000);
  const s=diagnosticSummary(d.snapshot());expect(s).toMatchObject({observed:2,eligible:2,attempted:1,synchronized:1,busySettlement:1,skippedHits:1,dispatchPreparation:{median:10},buyReply:{median:30,p95:40,count:3},settlement:{median:50},ready:{median:60}});
  expect(diagnosticCsv(d.snapshot())).toContain('"confirmed-direct-v1"');expect(d.snapshot().rows[0].exitEpochs).toEqual([102,102,102]);
 });
 it('counts neither ambiguous hits nor unconfirmed responses as successful samples',()=>{
  const d=new ExecutionDiagnostics('R_100','ensemble',1),t=tick(100,9);
  const row=d.record(t,forecast(t),{receivedAt:0,predictionMs:2},'not-attempted');
  d.begin(row,5);d.reply(0,10,'unconfirmed');d.settling();
  d.observe(tick(102,2),20);d.observe(tick(102,4),21);
  d.settled([{digit:1,state:'unconfirmed'}],'incomplete',0,30);d.finish(31,'',false);
  expect(diagnosticSummary(d.snapshot())).toMatchObject({unverified:1,buyReply:{count:0},settlement:{count:0},skippedHits:0});
  expect(d.snapshot().rows[0].ambiguous).toBe(true);
 });
 it('preserves a signed timing measurement when the market observation arrives after results',()=>{
  const d=new ExecutionDiagnostics('R_100','ensemble',1),t=tick(100,9);
  const row=d.record(t,forecast(t),{receivedAt:0,predictionMs:1},'not-attempted');
  d.begin(row,5);d.settling();d.settled(legs,'unverified',210,25);d.finish(26,'',false);
  expect(diagnosticSummary(d.snapshot()).settlement.count).toBe(0);
  d.observe(tick(102,2),30);
  expect(diagnosticSummary(d.snapshot()).settlement.median).toBe(-5);
  d.observe(tick(102,4),31);
  expect(diagnosticSummary(d.snapshot()).settlement.count).toBe(0);
 });
 it('bounds sample size and retains immutable published snapshots',()=>{
  const d=new ExecutionDiagnostics('R_100','ensemble',1);
  for(let i=0;i<DIAGNOSTIC_TICKS+3;i++){const t=tick(100+2*i,9);d.record(t,forecast(t),{receivedAt:i,predictionMs:1},'cooldown');}
  expect(d.full).toBe(true);expect(d.snapshot().rows).toHaveLength(DIAGNOSTIC_TICKS);
  const snapshot=d.snapshot();d.observe(tick(102,1),200);expect(snapshot.rows[0].observedDigit).toBeNull();
  expect(percentile([40,10,20],.95)).toBe(40);
 });
});
