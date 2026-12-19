import PublicMarketDataClient,{type PublicMarketRequest,type PublicMarketResponse} from '../../../features/digit-analyzer/services/public-market-data-client';
import {freezeScanPlan,freshSignalTick,SignalMarketScanner,type ScanPreferences,type ReadOnlyQuotePort} from '../market-scanner';
const preferences:ScanPreferences={sampleSize:2000,currency:'USD',referenceStake:1,quoteSource:'broker',family:'parity'};
const epoch=1800000000;
const catalog=['R_10','R_25','R_50'].map(symbol=>({symbol,displayName:symbol,market:'synthetic_index',exchange_is_open:1,is_trading_suspended:symbol==='R_50'?1:0}));
function fixture(){
 const requests:PublicMarketRequest[]=[];const messages=new Set<(m:PublicMarketResponse)=>void>();let state='live',disposed=false;
 const fake={connect:async()=>{},getState:()=>state,onStateChange:(f:(s:string)=>void)=>{f(state);return ()=>{};},onMessage:(f:(m:PublicMarketResponse)=>void)=>{messages.add(f);return ()=>messages.delete(f);},close:()=>{state='idle';},dispose:()=>{state='idle';disposed=true;messages.clear();},
 async request(q:PublicMarketRequest):Promise<PublicMarketResponse>{requests.push(q);
 if('active_symbols'in q)return {msg_type:'active_symbols',active_symbols:catalog};
 if('ticks_history'in q)return {msg_type:'history',pip_size:2,echo_req:q,history:{prices:Array.from({length:q.count},(_,i)=>1000+(i%10)/100),times:Array.from({length:q.count},(_,i)=>epoch-2*(q.count-i-1))}};
 if('ticks'in q)return {msg_type:'tick',subscription:{id:q.ticks},tick:{symbol:q.ticks,epoch:epoch+2,pip_size:2,quote:1000.07}};
 throw Error('Unexpected request');
 }};
 const emit=(symbol:string,n:number)=>{for(const f of messages)f({msg_type:'tick',subscription:{id:symbol},tick:{symbol,epoch:n,pip_size:2,quote:1000.08}});};
 return {client:fake as unknown as PublicMarketDataClient,requests,emit,get disposed(){return disposed;}};
}
describe('Signal read-only market scanning',()=>{
 it('freezes a bounded fair scan across explicitly open markets',()=>{
  const markets=Array.from({length:13},(_,i)=>({symbol:'1HZ'+(i+1)+'V',displayName:String(i),isOpen:true}));
  const plan=freezeScanPlan([...markets,{symbol:'R_10',displayName:'unknown'}],{...preferences,family:undefined});
  expect(plan.markets).toHaveLength(13);expect(plan.quoteTasks).toHaveLength(60);expect(new Set(plan.quoteTasks.map(t=>t.symbol)).size).toBe(13);expect(plan.requestedQuotes).toBe(520);expect(new Set(plan.quoteTasks.map(t=>t.contract.family)).size).toBe(3);
  const rotated=freezeScanPlan(markets,{...preferences,family:undefined},3);expect(rotated.quoteTasks[0]).not.toEqual(plan.quoteTasks[0]);
  const explicit=freezeScanPlan(markets,{...preferences,contractKey:'odd'},5);expect(explicit.quoteTasks.every(t=>t.contract.key==='odd')).toBe(true);
 });
 it('loads 2000 real-shaped history records and isolates live markets on one client',async()=>{
  const f=fixture(),scanner=new SignalMarketScanner(()=>{},()=>f.client,()=>epoch*1000,()=>1000);
  const s=await scanner.scan(preferences);
  expect(s.phase).toBe('ready');expect(s.rows.map(r=>r.market.symbol)).toEqual(['R_10','R_25']);
  expect(s.rows.every(r=>r.ticks.length===2000&&r.streaming&&r.result?.signal===null)).toBe(true);
  f.emit('R_10',epoch+4);
  expect(scanner.snapshot().rows[0].ticks[1999].epoch).toBe(epoch+4);
  expect(scanner.snapshot().rows[1].ticks[1999].epoch).toBe(epoch+2);
  expect(f.requests.filter(q=>'ticks_history'in q)).toHaveLength(2);
  expect(scanner.qualified()).toEqual([]);scanner.cancel();expect(f.disposed).toBe(true);expect(scanner.snapshot().rows).toEqual([]);
 });
 it('uses scoped quotes but stops requesting them on account change',async()=>{
  const f=fixture();let valid=true,calls=0;
  const port:ReadOnlyQuotePort={currency:'USD',source:'broker',valid:()=>valid,clock:async()=>({epochMs:epoch*1000,at:1000,uncertainty:500}),quote:async()=>{calls++;valid=false;return null;}};
  const scanner=new SignalMarketScanner(()=>{},()=>f.client,()=>epoch*1000,()=>1000);
  await scanner.scan(preferences,port);expect(calls).toBe(1);expect(scanner.qualified()).toEqual([]);scanner.cancel();
 });
 it('rejects stale, future and unsynchronized observations',()=>{
  const clock={epochMs:epoch*1000,at:1000,uncertainty:500};
  const tick={id:'R_10:'+epoch+':1',epoch,quote:'1000.07',digit:7};
  expect(freshSignalTick(clock,tick,1000)).toBe(true);expect(freshSignalTick(clock,tick,7000)).toBe(false);
  expect(freshSignalTick(clock,{...tick,epoch:epoch+4},1000)).toBe(false);expect(freshSignalTick(null,tick,1000)).toBe(false);
 });
 it('ignores a late response after cancellation',async()=>{
  const f=fixture();let resolve!:(r:PublicMarketResponse)=>void;
  f.client.request=()=>new Promise(r=>{resolve=r;});
  const scanner=new SignalMarketScanner(()=>{},()=>f.client);
  const pending=scanner.scan(preferences);await Promise.resolve();scanner.cancel();resolve({msg_type:'active_symbols',active_symbols:catalog});await pending;
  expect(scanner.snapshot().phase).toBe('idle');expect(f.disposed).toBe(true);
 });
});

describe('History-first quote coverage diagnostics',()=>{
 it('collects history before payouts and reports valid, invalid and failed responses',async()=>{
  const f=fixture();let calls=0;
  const port:ReadOnlyQuotePort={currency:'USD',source:'broker',valid:()=>true,clock:async()=>({epochMs:(epoch+2)*1000,at:1000,uncertainty:500}),quote:async(symbol,contract,stake)=>{
   expect(f.requests.filter(q=>'ticks_history'in q)).toHaveLength(2);
   calls++;if(calls===2)return null;if(calls===3)throw Error('Quote failed');
   return {symbol,key:contract.key,stake,ask:stake,payout:stake*1.95,currency:'USD',source:'broker',duration:1,at:(epoch+2)*1000};
  }};
  const scanner=new SignalMarketScanner(()=>{},()=>f.client,()=>(epoch+2)*1000,()=>1000);
  const r=await scanner.scan({...preferences,discoveryMode:'exploratory'},port);
  expect(r).toMatchObject({phase:'ready',attemptedQuotes:4,receivedQuotes:2,diagnostics:{planned:4,invalid:1,failed:1,freshAtEvaluation:2,clock:'synchronized',stop:'complete'}});
  expect(r.rows.every(x=>x.ticks.length===2000)).toBe(true);scanner.cancel();
 });
 it('preserves history and reports cooldown without retrying in a tight loop',async()=>{
  const f=fixture();let calls=0;
  const port:ReadOnlyQuotePort={currency:'USD',source:'broker',valid:()=>true,clock:async()=>({epochMs:(epoch+2)*1000,at:1000,uncertainty:500}),quote:async()=>{calls++;throw Object.assign(Error('cooldown'),{overUnderCooldown:true});}};
  const scanner=new SignalMarketScanner(()=>{},()=>f.client,()=>(epoch+2)*1000,()=>1000);
  const r=await scanner.scan(preferences,port);expect(calls).toBe(1);
  expect(r.diagnostics).toMatchObject({stop:'cooldown',failed:1,freshAtEvaluation:0,clock:'synchronized'});
  expect(r.rows.every(x=>x.ticks.length===2000)).toBe(true);expect(scanner.qualified()).toEqual([]);scanner.cancel();
 });
 it('does not report old quotes as fresh after evaluation delay',async()=>{
  const f=fixture();let wall=(epoch+2)*1000;
  const port:ReadOnlyQuotePort={currency:'USD',source:'broker',valid:()=>true,clock:async()=>{wall+=90001;return {epochMs:wall,at:1000,uncertainty:500};},quote:async(symbol,contract,stake)=>({symbol,key:contract.key,stake,ask:stake,payout:stake*1.95,currency:'USD',source:'broker',duration:1,at:wall})};
  const scanner=new SignalMarketScanner(()=>{},()=>f.client,()=>wall,()=>1000);
  const r=await scanner.scan(preferences,port);expect(r.receivedQuotes).toBe(4);expect(r.diagnostics).toMatchObject({freshAtEvaluation:0,expiredAtEvaluation:4});expect(scanner.qualified()).toEqual([]);scanner.cancel();
 });
});
