import type {PaperConfig} from '../paper-session';
import {LocalDemoSession} from '../local-demo-session';
import type {BrokerTransport,BrokerContract,Evidence} from '../broker-session';
import type {AnalyzerTick} from '../../../features/digit-analyzer/types/digit-analyzer.types';
import type {PredictionFrame} from '../prediction-engine';
const tick=(epoch:number,digit:number):AnalyzerTick=>({id:'R_100:'+epoch,epoch,digit,quote:'1000.0'+digit});
const frame=(t:AnalyzerTick):PredictionFrame=>({evaluated:null,upcoming:{symbol:'R_100',model:'ensemble',digits:[1,2,3],sourceId:t.id,sourceEpoch:t.epoch,scores:Array(10).fill(.1)}});
async function flush(){for(let i=0;i<50;i++)await Promise.resolve();}
function fixture(kind:'demo'|'real'='demo',recovery=false,config?:PaperConfig){
 let now=100000,seq=100,acquired=false,fail=false,calls=0;
 const buys=new Map<string,{digit:number;epoch:number;stake:number}>(),pending=new Map<string,(v:BrokerContract)=>void>();
 let evidence:Evidence[]=[];
 const transport:BrokerTransport={accountId:'fixture',kind,identity:()=>true,canTrade:()=>true,acquire:()=>{acquired=true;},release:()=>{acquired=false;},preflight:async()=>10000,capacity:()=>0,
 directBuy:async(_symbol,digit,stake,allowed)=>{if(!allowed()||fail&&digit===2)throw Error('Unknown purchase');calls++;const id=String(++seq);buys.set(id,{digit,epoch:now/1000,stake});return {id,price:stake,payout:stake*9};},
 save:rows=>{evidence=rows.map(r=>({...r}));},classify:()=> 'unconfirmed',settle:id=>new Promise(resolve=>{pending.set(id,resolve);}),reconcile:async()=>0};
 const session=new LocalDemoSession(transport,'R_100','ensemble',()=>{},()=>now,()=>now,()=>String(seq),1000,recovery,config);
 const advance=async(epoch:number,digit:number)=>{now=epoch*1000;const t=tick(epoch,digit);session.onTick(t,frame(t));await flush();};
 const settle=async(source:number,actual:number,exit=source+2)=>{for(const [id,resolve] of pending){const b=buys.get(id)!;if(b.epoch!==source)continue;resolve({contract_id:id,underlying_symbol:'R_100',contract_type:'DIGITMATCH',barrier:String(b.digit),status:b.digit===actual?'won':'lost',profit:(b.digit===actual?8*b.stake:-b.stake)/100,exit_spot:tick(exit,actual).quote,exit_spot_time:exit});pending.delete(id);}await flush();};
 const drain=async()=>{session.stop();for(const b of buys.values())await settle(b.epoch,9);};
 return {session,advance,settle,drain,get acquired(){return acquired;},get calls(){return calls;},get evidence(){return evidence;},fail:()=>{fail=true;}};
}
describe('independent local Demo execution (mock only)',()=>{
 it('rejects real accounts',()=>{expect(()=>fixture('real')).toThrow();});
 it('dispatches while earlier settlements are pending and applies four-tick late loss exactly once',async()=>{
  const h=fixture();try{await h.session.start();await h.advance(100,9);await h.advance(102,2);await h.advance(104,9);await h.advance(106,9);await h.advance(108,9);await h.advance(110,9);
   expect(h.session.snapshot()).toMatchObject({attempted:6,purchases:18,pending:6,peakPending:6,settled:0,profitCents:0});
   await h.settle(100,9,110);
   expect(h.session.snapshot()).toMatchObject({running:true,conflicts:1,falseWins:1,corrections:1,profitCents:-105,provisionalDebtCents:525,pending:5,reservedCents:525});
   expect(h.evidence).toHaveLength(15);expect(new Set(h.evidence.map(e=>e.roundId)).size).toBe(5);
   await h.settle(100,9,110);expect(h.session.snapshot().profitCents).toBe(-105);
   await h.advance(112,9);expect(h.calls).toBe(21);
  }finally{await h.drain();}
  expect(h.acquired).toBe(false);
 });
 it('uses corrected late loss for the next Demo stake without changing earlier dispatches',async()=>{
  const h=fixture('demo',true);
  try{await h.session.start();
   await h.advance(100,9);
   await h.advance(102,2);
   await h.advance(104,2);
   expect(h.session.snapshot().rounds.map(r=>r.stakeCents)).toEqual([35,35,35]);
   await h.settle(100,9,104);
   expect(h.session.snapshot()).toMatchObject({profitCents:-105,falseWins:1,running:true});
   // The second local win offsets the older corrected loss in round order.
   expect(h.session.snapshot().provisionalDebtCents).toBe(0);
   await h.advance(106,9);
   expect(h.session.snapshot().rounds[3]).toMatchObject({stakeCents:53,debtAtDispatch:105});
   await h.settle(102,9,106);
   // Corrected losses replace the previous provisional win. The next stake
   // incorporates all earlier losses and never rewrites existing purchases.
   expect(h.session.snapshot().provisionalDebtCents).toBe(315);
   await h.advance(108,2);
   expect(h.session.snapshot().rounds[4]).toMatchObject({stakeCents:35,debtAtDispatch:0});
  }finally{await h.drain();}
 });
 it('reserves all unresolved stakes and does not exceed fixed loss allowance',async()=>{
  const h=fixture();try{await h.session.start();for(let i=0;i<12;i++)await h.advance(100+2*i,9);
   expect(h.session.snapshot()).toMatchObject({attempted:10,purchases:30,reservedCents:1050,skippedRisk:2,profitCents:0});
  }finally{await h.drain();}
 });
 it('stops new orders on uncertain purchase and preserves unknown evidence',async()=>{
  const h=fixture();h.fail();try{await h.session.start();await h.advance(100,9);await h.advance(102,2);expect(h.calls).toBeLessThanOrEqual(2);await h.settle(100,9);expect(h.session.snapshot().running).toBe(false);expect(h.evidence.some(e=>e.state==='unconfirmed')).toBe(true);}
  finally{await h.drain();}
 });
});

describe('normal Engine B Demo runs (mocked transport)',()=>{
 const config:PaperConfig={symbol:'R_100',model:'ensemble',stakeCents:70,maxRounds:2};
 it('uses the chosen base stake, overlaps settlements, collects diagnostics and drains at round limit',async()=>{
  const h=fixture('demo',false,config);
  try{await h.session.start();await h.advance(100,9);await h.advance(102,2);await h.advance(104,9);
   expect(h.calls).toBe(6);
   expect(h.session.snapshot()).toMatchObject({normalRun:true,baseStakeCents:70,attempted:2,purchases:6,peakPending:2});
   expect(h.session.snapshot().rounds.map(r=>r.stakeCents)).toEqual([70,70]);
   await h.settle(100,2);await h.settle(102,9);
   expect(h.session.normalState()).toMatchObject({running:false,profitCents:210,wins:1,losses:1,confirmedCount:6,exposureCents:0});
   expect(h.session.normalState().rounds).toHaveLength(2);
  }finally{await h.drain();}
 });
 it('honors configured aggregate exposure while settlement is outstanding',async()=>{
  const h=fixture('demo',false,{...config,maxRounds:4,exposureCents:210});
  try{await h.session.start();await h.advance(100,9);await h.advance(102,9);
   expect(h.calls).toBe(3);expect(h.session.snapshot().skippedRisk).toBe(1);
   await h.settle(100,9);await h.advance(104,9);expect(h.calls).toBe(6);
  }finally{await h.drain();}
 });
 it('honors confirmed take-profit limits without sending further orders',async()=>{
  const h=fixture('demo',false,{...config,maxRounds:10,takeCents:100});
  try{await h.session.start();await h.advance(100,9);await h.advance(102,2);await h.settle(100,2);await h.advance(104,9);expect(h.calls).toBe(6);await h.settle(102,9);expect(h.session.normalState().running).toBe(false);}
  finally{await h.drain();}
 });
 it('uses configured base stake in normal recovery rather than the fixed diagnostic stake',async()=>{
  const h=fixture('demo',true,{...config,maxRounds:4,recovery:{maxAttempts:null,action:'stop'}});
  try{await h.session.start();await h.advance(100,9);await h.advance(102,9);
   expect(h.session.snapshot().rounds.map(r=>r.stakeCents)).toEqual([70,105]);
  }finally{await h.drain();}
 });
});
