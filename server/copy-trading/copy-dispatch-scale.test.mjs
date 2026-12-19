import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeDemoCopyFromMaster} from './demo-copy-dispatch.mjs';
import {executeRealCopyFromMaster} from './real-copy-dispatch.mjs';
import {createDemoCopyStore,DEMO_COPY_CANDIDATES,DEMO_COPY_CANDIDATES_PAGE} from './demo-copy-orders.mjs';
import {createRealCopyStore,REAL_COPY_CANDIDATES,REAL_COPY_CANDIDATES_PAGE} from './real-copy-orders.mjs';
import {dispatchCopyCandidates} from './copy-dispatch-scheduler.mjs';
import {clearWarmCopySessions} from './copy-warm-sessions.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const config={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_PAT_APP_ID:'scale-fixture',
 COPY_TRADING_DATABASE_ROLE:'ct_fixture_scale',COPY_TRADING_DISPATCH_CONCURRENCY:'32',
 COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_REAL_ORDER_DISPATCH:'true',COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_DEMO_ORDER_DISPATCH:'true'};
const account=(mode,n)=>(mode==='demo'?'DOT':'CR')+n;
for(const [mode,createStore,first,next,execute] of [
 ['demo',createDemoCopyStore,DEMO_COPY_CANDIDATES,DEMO_COPY_CANDIDATES_PAGE,executeDemoCopyFromMaster],
 ['real',createRealCopyStore,REAL_COPY_CANDIDATES,REAL_COPY_CANDIDATES_PAGE,executeRealCopyFromMaster]
]){
 test(mode+' candidate discovery paginates all 260 eligible followers without a 100-follower cap',async()=>{
  const now=1800000000000,master=account(mode,100),hint={accountId:master,currency:'USD',metadataComplete:true,buyPrice:0.5,contractId:'123',transactionId:'456',
   parameters:{contractType:'DIGITOVER',market:'R_100',basis:'stake',amount:0.5,duration:1,durationUnit:'t',barrier:'4'}};
  const receipt={kind:'server.transport.correlated_purchase',transportCorrelated:true,accountType:mode,sentAt:now-500,observedAt:now,hint};
  const v={brokerContractVerified:true,accountId:master,accountType:mode,contractId:'123',transactionId:'456',currency:'USD',buyPrice:0.5,market:'R_100',contractType:'DIGITOVER',purchaseTime:now/1000};
  const rows=Array.from({length:260},(_,i)=>({record_id:'12345678-1234-4234-8234-'+String(i).padStart(12,'0'),account_id:account(mode,1000+i),
   currency:'USD',settings_revision:3,consent_revision:2,sizing_mode:'fixed',fixed_stake_minor:25,multiplier_minor:null,max_stake_minor:100}));
  const calls=[];
  const store=createStore({env:config,clock:()=>now,query:async(sql,values)=>{
   calls.push(values);const offset=sql===first?0:rows.findIndex(r=>r.record_id===values[3])+1;
   assert.ok(sql===first||sql===next);return {rows:rows.slice(offset,offset+128)};
  }});
  assert.equal((await store.candidates(receipt,v)).length,260);
  assert.equal(calls.length,3);assert.equal(calls[1][3],rows[127].record_id);assert.equal(calls[2][3],rows[255].record_id);
 });
 test(mode+' 120-follower mock execution: two distinct events, warm reuse, replay blocked, fresh permission per buy',async()=>{
  const env={...config,COPY_TRADING_WARM_BROKER_SESSIONS:'true'}, followers=Array.from({length:120},(_,i)=>({accountId:account(mode,1000+i)}));
  const claimed=new Set(),orders=new Map(),buys=[],recorded=[],checks=[],sockets=[];
  let wave=1,otp=0,active=0,peak=0;
  const store={candidates:async()=>followers,reconcile:async()=>{},reserve:async c=>{
   const orderId=wave+':'+c.accountId;if(claimed.has(orderId))return null;claimed.add(orderId);
   active++;peak=Math.max(peak,active);
   const r={...c,accountType:mode,orderId,currency:'USD',stakeMinor:50,market:'R_100',contractType:'DIGITOVER',duration:1,barrier:'4'};orders.set(orderId,r);return r;
  },credential:async r=>'fixture-'+r.accountId,stillAuthorized:async r=>{await pause(1);checks.push(r.orderId);return true;},
  recordVerifiedReceipt:async(r,v)=>{assert.equal(v.accountId,r.accountId);recorded.push(r.orderId);active--;return {state:'settled'};}};
  const fetcher=async(url,opts)=>{
   await pause(1);const id=opts.headers.Authorization.slice('Bearer fixture-'.length);
   if(url.endsWith('/accounts'))return Response.json({data:[{account_id:id,account_type:mode,currency:'USD'}]});
   otp++;return Response.json({data:{url:'wss://api.derivws.com/trading/v1/options/ws/'+mode+'?otp='+id}});
  };
  class Socket extends EventTarget{
   readyState=0;
   constructor(url){super();this.id=new URL(url).searchParams.get('otp');this.reqIds=new Set();sockets.push(this);queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
   send(raw){
    const m=JSON.parse(raw);assert.equal(this.readyState,1);assert.ok(!this.reqIds.has(m.req_id));this.reqIds.add(m.req_id);
    if(m.buy)buys.push(wave+':'+this.id);
    const data=m.balance?{req_id:m.req_id,msg_type:'balance',balance:{loginid:this.id,currency:'USD',balance:100}}:
     {req_id:m.req_id,msg_type:'buy',echo_req:m,buy:{contract_id:1234,transaction_id:4567,buy_price:0.5}};
    setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)})),1);
   }
   close(){this.readyState=3;this.dispatchEvent(new Event('close'));}
  }
  const socketFactory=url=>new Socket(url),now=Date.now();
  const deps={env,query:async()=>{throw Error('mock store only');},fetcher,socketFactory,timeoutMs:1000,createStore:()=>store,
   verifyMaster:async()=>({brokerContractVerified:true}),verifyFollower:async a=>({accountId:a.accountId,accountType:mode,brokerContractVerified:true,settlementVerified:true})};
  try{
   for(const [w,expected] of [[1,120],[2,120],[2,0]]){
    wave=w;
    const receipt={accountType:mode,transportCorrelated:true,observedAt:Date.now(),hint:{accountId:account(mode,100),currency:'USD'}};
    const result=await execute({receipt,masterAccessToken:'fixture-master'},deps);
    assert.equal(result.settled,expected);assert.equal(result.skipped,120-expected);assert.equal(result.reservedUnresolved,0);
   }
   assert.equal(buys.length,240);assert.equal(new Set(buys).size,240);assert.deepEqual(buys.sort(),recorded.sort());assert.deepEqual(buys,checks.sort());
   assert.equal(otp,120);assert.equal(sockets.length,120);assert.ok(peak>4&&peak<=32);assert.ok(Date.now()-now<20000);
  }finally{clearWarmCopySessions();}
 });
}
test('concurrent master events share one process budget and stale waiting followers never run',async()=>{
 const env={COPY_TRADING_DISPATCH_CONCURRENCY:'8'};
 let active=0,peak=0,skips=0,runs=0,fresh=true;
 const run=async()=>{active++;peak=Math.max(peak,active);runs++;await pause(5);active--;fresh=false;};
 await Promise.all([1,2].map(()=>dispatchCopyCandidates(Array(40).fill(null),{env,appId:'shared-test',fresh:()=>fresh,run,onSkip:()=>skips++})));
 assert.equal(peak,8);assert.equal(runs,8);assert.equal(skips,72);
});
