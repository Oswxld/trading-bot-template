import {SignalBrokerSession,type SignalBrokerTransport,type Evidence} from '../signal-broker-session';
import {paperLimits} from '../signal-paper';
import {defaultTraderConfig} from '../trader-config';
import {scoreMarketSignals,type SignalQuote} from '../signal-scoring';
import {insideEntryWindow} from '../market-scanner';
const tick=(epoch:number,digit:number)=>({id:'R_100:'+epoch+':1',epoch,digit,quote:'1000.0'+digit});
const q:SignalQuote={symbol:'R_100',key:'even',currency:'USD',stake:1,ask:1,payout:1.95,at:99900,duration:1,source:'broker'};
const signal=scoreMarketSignals('R_100',Array.from({length:500},(_,i)=>tick(1000+2*i,i%2?2:9)),{even:q},{sampleSize:500,contractKey:'even',currency:'USD',referenceStake:1,quoteSource:'broker',now:100000,plannedMarkets:1}).signal!;
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};
function fixture(opts:{uncertain?:boolean;failSave?:boolean;stale?:boolean;wrongSettlement?:boolean;stopAfterBuy?:boolean;master?:boolean;masterStale?:boolean}={}){
 let held=false,buys=0,masterBuys=0,releases=0,now=1000,wall=100000,current=true;
 let records:Evidence[]=[];let session:SignalBrokerSession;
 const port:SignalBrokerTransport={accountId:'VRTC1',kind:'demo',identity:()=>true,canTrade:()=>held,acquire:()=>{held=true;},release:()=>{held=false;releases++;},capacity:()=>0,
 preflight:async()=>10000,balance:async()=>10095,quote:async()=>{if(opts.stale)current=false;return {id:'quote',ask:100,payout:195,at:wall};},
 save:rows=>{if(opts.failSave&&rows.length)throw Error('Storage unavailable');records=rows;},
 buy:async(_q,allowed)=>{if(!allowed())throw Error('Not dispatched');buys++;if(opts.uncertain)throw Error('Lost acknowledgement');if(opts.stopAfterBuy)session.stop();return {id:'123',price:100};},
 ...(opts.master?{prepareMasterPurchase:(_q:unknown,_tick:unknown,allowed:()=>boolean)=>({operationId:'fixture-operation',send:async()=>{
  if(!allowed())throw Error('Not dispatched');
  expect(records).toMatchObject([{state:'buying',operationId:'fixture-operation'}]);masterBuys++;
  if(opts.masterStale)throw Object.assign(Error('No purchase sent'),{staleSignal:true});
  if(opts.uncertain)throw Error('Lost acknowledgement');
  if(opts.stopAfterBuy)session.stop();return {id:'123',price:100};
 }})}:{}),
 classify:e=> (e as {staleSignal?:boolean})?.staleSignal===true?'not-purchased':'unconfirmed',settle:async()=>{session.onTick(tick(2004,2),true);return {contract_id:opts.wrongSettlement?'999':'123',status:'won',underlying:'R_100',contract_type:'DIGITEVEN',profit:.95,exit_tick_time:2004};}};
 session=new SignalBrokerSession(port,paperLimits({...defaultTraderConfig(),takeEnabled:true,takeMode:'wins',takeWins:'1'}),signal,()=>{},()=>wall,()=>now,()=>current);
 return {session,port,get buys(){return buys;},get masterBuys(){return masterBuys;},get releases(){return releases;},get records(){return records;},advance:(n:number)=>{now+=n;wall+=n;}};
}
describe('Broker order safety with mock transport only',()=>{
 it('requires the whole broker clock uncertainty interval inside the source tick',()=>{
  const t=tick(2000,9),clock={epochMs:2000500,at:1000,uncertainty:200};
  expect(insideEntryWindow(clock,t,2,1000)).toBe(true);
  expect(insideEntryWindow(clock,t,2,2400)).toBe(false);
  expect(insideEntryWindow(null,t,2,1000)).toBe(false);
  expect(insideEntryWindow({...clock,uncertainty:600},t,2,1000)).toBe(false);
 });
 it('requires a new entry, verifies actual settlement and stops at cumulative win target',async()=>{
  const f=fixture();await f.session.start(tick(2000,9),60000);
  f.session.onTick(tick(2000,9),true);expect(f.buys).toBe(0);
  f.session.onTick(tick(2002,9),true);await flush();
  expect(f.buys).toBe(1);expect(f.records).toEqual([]);expect(f.session.snapshot()).toMatchObject({running:false,unconfirmed:false,risk:{wins:1,profit:95,balance:10095,running:false},trades:[{id:'123',timingVerified:true}]});expect(f.releases).toBe(1);
 });
 it('does not dispatch when source tick expires during quote or storage fails',async()=>{
  for(const opts of [{stale:true},{failSave:true}]){const f=fixture(opts);await f.session.start(tick(2000,2),60000);f.session.onTick(tick(2002,9),true);await flush();expect(f.buys).toBe(0);f.session.stop();}
 });
 it('retains unknown purchase evidence, blocks further orders and releases lock',async()=>{
  const f=fixture({uncertain:true});await f.session.start(tick(2000,2),60000);f.session.onTick(tick(2002,9),true);await flush();expect(f.records).toMatchObject([{contractId:null,state:'unconfirmed'}]);expect(f.session.snapshot()).toMatchObject({running:false,unconfirmed:true,risk:{wins:0,profit:0}});f.session.onTick(tick(2006,9),true);expect(f.buys).toBe(1);
 });
 it('does not fabricate a result from a mismatched settlement',async()=>{
  const f=fixture({wrongSettlement:true});await f.session.start(tick(2000,2),60000);f.session.onTick(tick(2002,9),true);await flush();expect(f.records).toMatchObject([{contractId:'123',state:'unconfirmed'}]);expect(f.session.snapshot()).toMatchObject({running:false,unconfirmed:true,risk:{profit:0,wins:0}});
 });
 it('allows an already purchased contract to settle after Stop',async()=>{
  const f=fixture({stopAfterBuy:true});await f.session.start(tick(2000,2),60000);f.session.onTick(tick(2002,9),true);await flush();expect(f.session.snapshot()).toMatchObject({running:false,unconfirmed:false,risk:{profit:95,wins:1}});expect(f.records).toEqual([]);expect(f.releases).toBe(1);
 });
});


describe('Signal Trader guarded master purchase plan',()=>{
 it('persists the operation before dispatch, uses no direct buy and reconciles its settlement',async()=>{
  const f=fixture({master:true,stopAfterBuy:true});await f.session.start(tick(2000,2),60000);
  f.session.onTick(tick(2002,9),true);await flush();
  expect(f.masterBuys).toBe(1);expect(f.buys).toBe(0);expect(f.records).toEqual([]);
  expect(f.session.snapshot()).toMatchObject({running:false,unconfirmed:false,risk:{wins:1,profit:95}});
 });
 it('retains uncertain master evidence and never falls back to direct buy',async()=>{
  const f=fixture({master:true,uncertain:true});await f.session.start(tick(2000,2),60000);
  f.session.onTick(tick(2002,9),true);await flush();
  expect(f.records).toMatchObject([{operationId:'fixture-operation',state:'unconfirmed'}]);
  f.session.onTick(tick(2004,9),true);await flush();
  expect(f.masterBuys).toBe(1);expect(f.buys).toBe(0);expect(f.session.snapshot().running).toBe(false);
 });
 it('clears definitive stale evidence but does not retry the same tick',async()=>{
  const f=fixture({master:true,masterStale:true});await f.session.start(tick(2000,2),60000);
  f.session.onTick(tick(2002,9),true);await flush();
  expect(f.records).toEqual([]);expect(f.session.snapshot()).toMatchObject({running:true,unconfirmed:false});
  f.session.onTick(tick(2002,9),true);await flush();
  expect(f.masterBuys).toBe(1);expect(f.buys).toBe(0);f.session.stop();
 });
 it('blocks master dispatch if pending evidence cannot be written',async()=>{
  const f=fixture({master:true,failSave:true});await f.session.start(tick(2000,2),60000);
  f.session.onTick(tick(2002,9),true);await flush();
  expect(f.masterBuys).toBe(0);expect(f.buys).toBe(0);expect(f.session.snapshot().running).toBe(false);
 });
});
