import {SignalPaperSession,paperLimits} from '../signal-paper';
import {defaultTraderConfig} from '../trader-config';
import {scoreMarketSignals,type SignalQuote} from '../signal-scoring';
const tick=(epoch:number,digit:number)=>({id:'R_100:'+epoch+':1',epoch,digit,quote:'1000.0'+digit});
const q:SignalQuote={symbol:'R_100',key:'even',currency:'USD',stake:1,ask:1,payout:1.95,at:99900,duration:1,source:'broker'};
const signal=scoreMarketSignals('R_100',Array.from({length:500},(_,i)=>tick(1000+2*i,i%2?2:9)),{even:q},{sampleSize:500,contractKey:'even',currency:'USD',referenceStake:1,quoteSource:'broker',now:100000,plannedMarkets:1}).signal!;
describe('Signal paper session',()=>{
 it('waits for a new entry and settles the next observed digit, using integer cents',()=>{
  const e=new SignalPaperSession(()=>1000);e.start(paperLimits(defaultTraderConfig()),signal,tick(2000,9),60000);
  expect(e.accept(tick(2000,9),true,true).pending).toBeNull();
  expect(e.accept(tick(2002,9),true,true).pending?.stake).toBe(100);
  expect(e.accept(tick(2004,2),true,true)).toMatchObject({wins:1,profit:95,balance:10095,totalStake:100,totalPayout:195});
  e.accept(tick(2006,9),true,true);expect(e.accept(tick(2008,3),true,true)).toMatchObject({wins:1,losses:1,profit:-5,balance:9995});
 });
 it('voids missing intervals and retains the ledger on a subsequent run',()=>{
  const e=new SignalPaperSession(()=>1000),c=paperLimits(defaultTraderConfig());e.start(c,signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);
  expect(e.accept(tick(2006,2),true,true)).toMatchObject({running:false,voids:1,balance:10000,profit:0});e.start(c,signal,tick(2010,2),60000);expect(e.snapshot().voids).toBe(1);
 });
 it('settles pending after expiry without creating another entry; rejects unimplemented modes',()=>{
  const e=new SignalPaperSession(()=>1000);e.start(paperLimits(defaultTraderConfig()),signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);
  expect(e.accept(tick(2004,2),true,false)).toMatchObject({running:false,wins:1,pending:null});
  expect(()=>paperLimits({...defaultTraderConfig(),recovery:'martingale',multiplier:'0'})).toThrow();expect(()=>paperLimits({...defaultTraderConfig(),execution:'broker'})).toThrow();
 });
 it('enforces prospective loss and cumulative winning-trade limits',()=>{
  const e=new SignalPaperSession(()=>1000),c=paperLimits({...defaultTraderConfig(),takeEnabled:true,takeMode:'wins',takeWins:'1'});e.start(c,signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);expect(e.accept(tick(2004,2),true,true)).toMatchObject({running:false,wins:1,reason:'Winning trades target reached'});
  expect(()=>new SignalPaperSession(()=>1000).start(paperLimits({...defaultTraderConfig(),stopLoss:'0.50'}),signal,tick(2000,2),60000)).toThrow();
 });
});

describe('Paper recovery integration',()=>{
 const config=(extra:Partial<ReturnType<typeof defaultTraderConfig>>={})=>paperLimits({...defaultTraderConfig(),recovery:'cumulative',maxStake:'100',stopLoss:'100',maxDrawdown:'100',...extra});
 it('uses rounded net payout and preserves recovery after stop and re-arm',()=>{
  const e=new SignalPaperSession(()=>1000),c=config();e.start(c,signal,tick(2000,2),60000);
  e.accept(tick(2002,9),true,true);e.accept(tick(2004,3),true,true);
  expect(e.snapshot()).toMatchObject({profit:-100,nextStake:206,recovery:{loss:100,target:95}});
  e.stop();e.start(c,signal,tick(2010,2),60000);expect(e.snapshot().nextStake).toBe(206);
  e.accept(tick(2012,9),true,true);e.accept(tick(2014,2),true,true);
  expect(e.snapshot()).toMatchObject({profit:95,nextStake:100,recovery:{loss:0,totalAttempts:1,recoveredCycles:1}});
 });
 it('martingale escalates on loss and resets after a win without erasing P/L',()=>{
  const e=new SignalPaperSession(()=>1000);e.start(config({recovery:'martingale'}),signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);e.accept(tick(2004,3),true,true);
  expect(e.snapshot().nextStake).toBe(200);e.accept(tick(2006,9),true,true);e.accept(tick(2008,2),true,true);expect(e.snapshot()).toMatchObject({profit:90,nextStake:100,recovery:{loss:0,recoveredCycles:1}});
 });
 it('pauses at the attempt cap; acknowledgment retains losses',()=>{
  const e=new SignalPaperSession(()=>1000),c=config({maxAttempts:'1',failure:'pause'});e.start(c,signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);e.accept(tick(2004,3),true,true);e.accept(tick(2006,9),true,true);e.accept(tick(2008,3),true,true);
  expect(e.snapshot()).toMatchObject({running:false,profit:-306,recovery:{paused:true,loss:306,attempts:1}});
  expect(()=>e.start(c,signal,tick(2010,2),60000)).toThrow();e.acknowledgeRecovery();expect(e.snapshot()).toMatchObject({profit:-306,nextStake:100,recovery:{paused:false,loss:0,acceptedLoss:306}});
 });
 it('hard max stake prevents a recovery entry',()=>{
  const e=new SignalPaperSession(()=>1000);e.start(config({maxStake:'2'}),signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);expect(e.accept(tick(2004,3),true,true)).toMatchObject({running:false,reason:'Maximum stake limit',profit:-100,pending:null});
 });
});

describe('Hard paper risk protection',()=>{
 it('trailing floor activates from peak profit and blocks a worst-case loss before dispatch',()=>{
  const e=new SignalPaperSession(()=>1000),c=paperLimits({...defaultTraderConfig(),trailingActivation:'0.95',trailingStop:'0.50'});
  e.start(c,signal,tick(2000,2),60000);e.accept(tick(2002,9),true,true);e.accept(tick(2004,2),true,true);
  expect(e.snapshot()).toMatchObject({profit:95,running:false,terminalReason:'Next trade could exceed trailing profit stop',pending:null});
  expect(()=>e.start(c,signal,tick(2010,2),60000)).toThrow('reset required');
 });
 it('counts cumulative wins across a loss and forbids restart at target',()=>{
  const e=new SignalPaperSession(()=>1000),c=paperLimits({...defaultTraderConfig(),takeEnabled:true,takeMode:'wins',takeWins:'2'});
  e.start(c,signal,tick(2000,2),60000);
  for(const [epoch,digit] of [[2002,9],[2004,2],[2006,9],[2008,3],[2010,9],[2012,2]])e.accept(tick(epoch,digit),true,true);
  expect(e.snapshot()).toMatchObject({wins:2,losses:1,profit:90,running:false,terminalReason:'Winning trades target reached'});
  expect(()=>e.start(c,signal,tick(2014,2),60000)).toThrow('reset required');
 });
 it('settles a pending trade after duration limit then prevents new exposure',()=>{
  let now=1000;const e=new SignalPaperSession(()=>now),c=paperLimits({...defaultTraderConfig(),sessionMinutes:'1'});
  e.start(c,signal,tick(2000,2),100000);now=60000;e.accept(tick(2002,9),true,true);now=62000;e.heartbeat(true,true);
  expect(e.snapshot().pending).not.toBeNull();e.accept(tick(2004,2),true,true);
  expect(e.snapshot()).toMatchObject({running:false,wins:1,terminalReason:'Session duration reached'});
 });
 it('validates paired trailing fields and ignores inactive take-profit field',()=>{
  const c=defaultTraderConfig();
  expect(()=>paperLimits({...c,trailingActivation:'1'})).toThrow();
  expect(paperLimits({...c,takeEnabled:true,takeMode:'wins',takeWins:'2',takeAmount:'bad'})).toMatchObject({takeWins:2,takeAmount:null});
  expect(paperLimits({...c,takeEnabled:false,takeWins:'bad'})).toMatchObject({takeWins:null,takeAmount:null});
 });
});

it('resumes after expiry without resetting cumulative wins, duration or balances',()=>{
 let now=1000;const e=new SignalPaperSession(()=>now),c=paperLimits({...defaultTraderConfig(),takeEnabled:true,takeMode:'wins',takeWins:'2'});
 e.start(c,signal,tick(2000,2),2000);e.accept(tick(2002,9),true,true);e.accept(tick(2004,2),true,true);
 now=2000;e.heartbeat(false,true);expect(e.snapshot()).toMatchObject({running:false,wins:1,profit:95,startedAt:1000});
 now=3000;e.start(c,signal,tick(2010,2),60000,true);
 expect(e.snapshot()).toMatchObject({running:true,wins:1,profit:95,balance:10095,startedAt:1000});
 e.accept(tick(2012,9),true,true);e.accept(tick(2014,2),true,true);
 expect(e.snapshot()).toMatchObject({running:false,wins:2,profit:190,terminalReason:'Winning trades target reached'});
});
