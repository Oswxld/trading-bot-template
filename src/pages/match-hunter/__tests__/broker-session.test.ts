import {BrokerSession,type BrokerTransport,type BrokerContract,type Evidence,type Quote} from '../broker-session';
import type {AnalyzerTick} from '../../../features/digit-analyzer/types/digit-analyzer.types';
import type {PaperConfig} from '../paper-session';
import type {Forecast,PredictionFrame} from '../prediction-engine';
const config={symbol:'R_100',model:'ensemble' as const,stakeCents:100,maxRounds:10};
const tick=(n:number,digit:number):AnalyzerTick=>({id:'R_100:'+n,epoch:n,digit,quote:'1000.0'+digit});
const frame=(t:AnalyzerTick):PredictionFrame=>{const upcoming:Forecast={symbol:'R_100',model:'ensemble',digits:[1,2,3],sourceId:t.id,sourceEpoch:t.epoch,scores:Array(10).fill(.1)};return {upcoming,evaluated:null};};
async function flush(){for(let i=0;i<25;i++)await Promise.resolve();}
function harness(kind:'real'|'demo'='real',cfg:PaperConfig=config,diagnosticSampleSize:number|null=null){
 let time=100000,id=100,round=0,acquired=false,failDigit:number|null=null;
 const pending=new Map<string,{q:Quote;resolve:(c:BrokerContract)=>void}>();
 const quotes=new Map<string,Quote>();const saved:Evidence[][]=[];let calls=0;let multiplier=9;
 const transport:BrokerTransport={accountId:'fixture-account',kind,identity:()=>true,canTrade:()=>true,acquire:()=>{acquired=true;},release:()=>{acquired=false;},preflight:async()=>10000,capacity:()=>0,
  save:rows=>{saved.push(rows.map(r=>({...r})));},
  directBuy:async(_symbol,digit,stake,allowed)=>{if(!allowed())throw Error('Stale');calls++;if(digit===failDigit)throw Error('Unconfirmed');const q={id:'quote'+(++id),digit,price:stake,payout:stake*multiplier};quotes.set(q.id,q);return {id:q.id.slice(5),price:q.price,payout:q.payout};},
  classify:()=> 'unconfirmed',
  settle:id=>new Promise(resolve=>{pending.set(id,{q:quotes.get('quote'+id)!,resolve});}),
  reconcile:async()=>0
 };
 const session=new BrokerSession(transport,cfg,()=>{},()=>time,()=>String(++round),diagnosticSampleSize);
 const advance=async(n:number,digit:number)=>{time=n*1000;session.onTick(tick(n,digit),frame(tick(n,digit)));await flush();};
 const settle=async(n:number,digit:number,split=false)=>{await advance(n,digit);for(const [key,p] of pending){p.resolve({contract_id:key,underlying_symbol:'R_100',contract_type:'DIGITMATCH',barrier:String(p.q.digit),status:p.q.digit===digit?'won':'lost',profit:(p.q.digit===digit?p.q.payout-p.q.price:-p.q.price)/100,exit_spot:tick(n,digit).quote,exit_spot_time:split&&p.q.digit===1?n+2:n});pending.delete(key);}await flush();};
 return {session,advance,settle,saved,get calls(){return calls;},get acquired(){return acquired;},fail:(digit:number)=>{failDigit=digit;},multiplier:(m:number)=>{multiplier=m;}};
}
describe('Match Hunter account execution (mocked transport, no orders sent to Deriv)',()=>{
 for(const kind of ['real','demo'] as const)it('supports '+kind+' with direct buy payout and settled profit',async()=>{
  const h=harness(kind);try{await h.session.start();await h.advance(100,8);expect(h.calls).toBe(3);expect(h.saved[1]?.length??h.saved[0].length).toBeGreaterThan(0);await h.settle(102,2);
  expect(h.session.snapshot()).toMatchObject({kind,profitCents:600,wins:1,confirmedCount:3,unconfirmedCount:0,totalStakeCents:300,totalPayoutCents:900});expect(h.session.snapshot().rounds[0].status).toBe('synchronized');}finally{h.session.stop();}
 });
 it('stops on split-tick but preserves actual financial results',async()=>{
  const h=harness();try{await h.session.start();await h.advance(100,8);await h.settle(102,2,true);
  expect(h.session.snapshot()).toMatchObject({running:false,profitCents:600,wins:0,losses:0,confirmedCount:3});expect(h.session.snapshot().rounds[0].status).toBe('split-tick');expect(h.acquired).toBe(false);
  await h.advance(104,8);expect(h.calls).toBe(3);}finally{h.session.stop();}
 });
 it('blocks rearming on uncertain purchases and retains pending evidence',async()=>{
  const h=harness();h.fail(2);try{await h.session.start();await h.advance(100,8);await h.settle(102,2);
  expect(h.session.snapshot()).toMatchObject({running:false,profitCents:-200,confirmedCount:2,unconfirmedCount:1});expect(h.saved[h.saved.length-1]).toMatchObject([{digit:2,state:'unconfirmed'}]);}finally{h.session.stop();}
 });
 it('recovery uses actual purchase payout ratios rather than fixed paper payouts',async()=>{
  const h=harness('real',{...config,recovery:{maxAttempts:null,action:'stop'}});h.multiplier(8);
  try{await h.session.start();await h.advance(100,8);await h.settle(102,9);
  expect(h.session.snapshot()).toMatchObject({profitCents:-300,nextStakeCents:160,recovery:{lossCents:300}});
  await h.advance(104,8);await h.settle(106,1);
  expect(h.session.snapshot()).toMatchObject({profitCents:500,nextStakeCents:100,recovery:{lossCents:0,recoveredCycles:1}});}finally{h.session.stop();}
 });
});

describe('positive account P/L does not suppress recovery',()=>{
 for(const kind of ['real','demo'] as const)it('starts a new cycle after profitable rounds on '+kind,async()=>{
  const h=harness(kind,{...config,recovery:{maxAttempts:null,action:'stop'}});
  try{
   await h.session.start();await h.advance(100,8);await h.settle(102,1);
   await h.advance(104,8);await h.settle(106,2);
   await h.advance(108,8);await h.settle(110,9);
   expect(h.session.snapshot()).toMatchObject({profitCents:900,nextStakeCents:150,recovery:{lossCents:300},quoteBasis:{stakeCents:100,payoutCents:900}});
   await h.advance(112,8);await h.settle(114,9);
   expect(h.session.snapshot()).toMatchObject({profitCents:450,nextStakeCents:225,recovery:{lossCents:750}});
   await h.advance(116,8);await h.settle(118,1);
   expect(h.session.snapshot()).toMatchObject({profitCents:1800,nextStakeCents:100,recovery:{lossCents:0,recoveredCycles:1}});
  }finally{h.session.stop();}
 });
});

describe('broker winning-round take profit (mock only)',()=>{
 for(const kind of ['real','demo'] as const)it('stops exactly at cumulative goal on '+kind,async()=>{
  const h=harness(kind,{...config,takeWins:2,recovery:{maxAttempts:null,action:'stop'}});
  try{await h.session.start();
   await h.advance(100,8);await h.settle(102,9);
   await h.advance(104,8);await h.settle(106,1);
   expect(h.session.snapshot()).toMatchObject({wins:1,losses:1,running:true,profitCents:600});
   await h.advance(108,8);await h.settle(110,9);
   await h.advance(112,8);await h.settle(114,2);
   expect(h.session.snapshot()).toMatchObject({wins:2,losses:2,running:false,profitCents:1200,reason:'Winning rounds target reached'});
   await h.advance(116,8);expect(h.calls).toBe(12);expect(h.acquired).toBe(false);
  }finally{h.session.stop();}
 });
 it('rejects simultaneous goals and invalid round targets',()=>{
  for(const limits of [{takeCents:100,takeWins:1},{takeWins:0},{takeWins:11},{takeWins:1.2}])expect(()=>harness('demo',{...config,...limits})).toThrow();
 });
 it('never counts split settlements toward a win target',async()=>{
  const h=harness('demo',{...config,takeWins:1});try{await h.session.start();await h.advance(100,8);await h.settle(102,2,true);expect(h.session.snapshot()).toMatchObject({wins:0,running:false});expect(h.session.snapshot().reason).toContain('split-tick');}finally{h.session.stop();}
 });
});

 it('stops after a confirmed round when actual direct-buy payout cannot cover the three stakes',async()=>{
  const h=harness('demo');h.multiplier(3);try{await h.session.start();await h.advance(100,8);expect(h.calls).toBe(3);await h.settle(102,9);expect(h.session.snapshot()).toMatchObject({running:false,profitCents:-300,confirmedCount:3});await h.advance(104,8);expect(h.calls).toBe(3);}finally{h.session.stop();}
 });

describe('bounded demo diagnostics',()=>{
 const diagnosticConfig:PaperConfig={...config,stakeCents:35,maxRounds:30,lossCents:1050,maxDurationSeconds:300};
 it('cannot activate on real accounts or with recovery enabled',()=>{
  expect(()=>harness('real',diagnosticConfig,1000)).toThrow();
  expect(()=>harness('demo',{...diagnosticConfig,recovery:{maxAttempts:1,action:'stop'}},1000)).toThrow();
  expect(()=>harness('demo',{...diagnosticConfig,stakeCents:100},1000)).toThrow();
 });
 it('records a skipped eligible prediction while waiting without changing confirmed P/L or order count',async()=>{
  const h=harness('demo',diagnosticConfig,1000);
  try{await h.session.start();await h.advance(100,8);expect(h.calls).toBe(3);await h.settle(102,2);
   expect(h.calls).toBe(3);expect(h.session.snapshot()).toMatchObject({wins:1,profitCents:210,diagnostics:{version:'confirmed-direct-v1',rows:[{status:'attempted',audit:'synchronized',observedDigit:2,exitEpochs:[102,102,102]},{status:'busy-settlement'}]}});
  }finally{h.session.stop();}
 });
});
