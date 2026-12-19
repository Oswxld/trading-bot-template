import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeDemoCopyFromMaster} from './demo-copy-dispatch.mjs';
const now=1800000000000;
const env={COPY_TRADING_DEMO_ORDER_DISPATCH:'true',COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_PAT_APP_ID:'fixture-app'};
const receipt={accountType:'demo',transportCorrelated:true,observedAt:now,hint:{accountId:'DOT100',currency:'USD'}};
const reservation={accountId:'DOT200',accountType:'demo',currency:'USD',stakeMinor:50,market:'R_100',contractType:'DIGITOVER',duration:1,barrier:'4',orderId:'fixture-order'};
function mock({allow=true,balance=100,accountType='demo',receiptError=false,stillAllowed=true}={}){
 const calls=[],frames=[],urls=[];
 const candidate={accountId:'DOT200'};
 const store={candidates:async()=>{calls.push('candidates');return [candidate]},reconcile:async()=>{calls.push('reconcile')},reserve:async()=>{calls.push('reserve');return allow?reservation:null},
  credential:async()=>{calls.push('credential');return 'fixture-pat'},stillAuthorized:async()=>{calls.push('recheck');return stillAllowed},
  recordVerifiedReceipt:async(r,verified)=>{calls.push('record');assert.equal(r,reservation);assert.equal(verified.accountType,'demo');return {state:'settled'}}};
 const fetcher=async(u,o)=>{
  assert.equal(o.headers.Authorization,'Bearer fixture-pat');assert.equal(o.headers['Deriv-App-ID'],'fixture-app');urls.push(u);
  return Response.json(u.endsWith('/accounts')?{data:[{account_id:'DOT200',account_type:accountType,currency:'USD'}]}:
   {data:{url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture'}});
 };
 const socketFactory=url=>{
  assert.match(url,/\/ws\/demo\?/);
  class Socket extends EventTarget{
   send(raw){
    const m=JSON.parse(raw);frames.push(m);
    const reply=m.balance?{req_id:1,msg_type:'balance',balance:{loginid:'DOT200',currency:'USD',balance}}:
      receiptError?{req_id:2,error:{code:'fixture'}}:{req_id:2,msg_type:'buy',buy:{contract_id:1234,transaction_id:4567,buy_price:0.5},echo_req:m};
    this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(reply)}));
   }
   close(){calls.push('close')}
  }
  const s=new Socket();queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const deps={env,query:async()=>{throw Error('fixture uses injected store only')},clock:()=>now,fetcher,socketFactory,timeoutMs:500,
  createStore:()=>store,verifyMaster:async()=>{calls.push('verifyMaster');return {brokerContractVerified:true}},
  verifyFollower:async(args)=>{calls.push('verifyFollower');assert.equal(args.accountType,'demo');assert.equal(args.reference.contractId,'1234');assert.equal(args.reference.stakeMinor,50);return {accountType:'demo',brokerContractVerified:true,settlementVerified:true}}};
 return {deps,calls,frames,urls};
}
const args={receipt,masterAccessToken:'fixture-master'};
test('default-off and non-demo master cannot reach credential or broker socket',async()=>{
 const f=mock();const result=await executeDemoCopyFromMaster(args,{...f.deps,env:{...env,COPY_TRADING_DEMO_ORDER_DISPATCH:'false'}});
 assert.equal(result.state,'disabled_or_ineligible');assert.deepEqual(f.calls,[]);assert.deepEqual(f.frames,[]);
 const d=await executeDemoCopyFromMaster({...args,receipt:{...receipt,accountType:'real'}},f.deps);
 assert.equal(d.state,'disabled_or_ineligible');assert.deepEqual(f.calls,[]);
});
test('demo broker adapter only sends after reservation, ownership, balance and permission recheck (mock only)',async()=>{
 const f=mock();const r=await executeDemoCopyFromMaster(args,f.deps);
 assert.equal(r.settled,1);assert.equal(r.retryAllowed,false);
 assert.deepEqual(f.calls,['verifyMaster','candidates','reconcile','reserve','credential','recheck','close','verifyFollower','record']);
 assert.equal(f.frames.length,2);assert.equal(f.frames[1].parameters.amount,0.5);assert.equal(f.frames[1].parameters.barrier,'4');
 assert.match(f.urls[1],/DOT200\/otp$/);
});
test('blocked reservations, mismatched mode, balance or revoked permission never submit mock purchase',async()=>{
 for(const options of [{allow:false},{accountType:'real'},{balance:0},{stillAllowed:false}]){
  const f=mock(options);const r=await executeDemoCopyFromMaster(args,f.deps);
  assert.equal(r.confirmed+r.settled,0);assert.equal(f.frames.filter(m=>m.buy).length,0);assert.equal(f.calls.includes('record'),false);
 }
});
test('ambiguous confirmation remains unresolved and never retries (mock only)',async()=>{
 const f=mock({receiptError:true});const r=await executeDemoCopyFromMaster(args,f.deps);
 assert.equal(r.reservedUnresolved,1);assert.equal(f.frames.filter(m=>m.buy).length,1);assert.equal(r.retryAllowed,false);
 assert.equal(f.calls.includes('record'),false);
});
test('two enrolled Demo followers each copy two distinct master events; replay cannot buy again',async()=>{
 const followers=['DOT200','DOT201'],used=new Set(),buys=[],records=[];
 const fixture={...env,COPY_TRADING_REAL_ORDER_DISPATCH:'false',COPY_TRADING_REAL_CONTROLS:'false'};
 let eventId='123';
 const store={
  candidates:async()=>followers.map(accountId=>({accountId})),
  reconcile:async()=>{},
  reserve:async(c)=>{
   const key=eventId+':'+c.accountId;
   if(used.has(key))return null;
   used.add(key);return {...reservation,accountId:c.accountId,orderId:key};
  },
  credential:async r=>'pat-'+r.accountId,
  stillAuthorized:async()=>true,
  recordVerifiedReceipt:async(r,v)=>{assert.equal(v.accountId,r.accountId);records.push(r.orderId);return {state:'settled'}}
 };
 const fetcher=async(url,o)=>{
  const accountId=o.headers.Authorization.slice('Bearer pat-'.length);
  assert.ok(followers.includes(accountId));
  return Response.json(url.endsWith('/accounts')?{data:[{account_id:accountId,account_type:'demo',currency:'USD'}]}:
   {data:{url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp='+accountId}});
 };
 const socketFactory=url=>{
  const accountId=new URL(url).searchParams.get('otp');
  class Socket extends EventTarget{
   send(raw){
    const m=JSON.parse(raw);
    if(m.buy)buys.push(eventId+':'+accountId);
    const data=m.balance?{req_id:1,msg_type:'balance',balance:{loginid:accountId,currency:'USD',balance:100}}:
     {req_id:2,msg_type:'buy',buy:{contract_id:1234,transaction_id:4567,buy_price:0.5},echo_req:m};
    this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));
   }
   close(){}
  }
  const s=new Socket();queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const deps={env:fixture,query:async()=>{throw Error('injected store')},clock:()=>now,fetcher,socketFactory,timeoutMs:500,
  createStore:()=>store,verifyMaster:async()=>({brokerContractVerified:true}),
  verifyFollower:async a=>({accountId:a.accountId,accountType:'demo',brokerContractVerified:true,settlementVerified:true})};
 for(const [id,expected] of [['123',2],['124',2],['124',0]]){
  eventId=id;
  const result=await executeDemoCopyFromMaster({...args,receipt:{...receipt,hint:{...receipt.hint,contractId:id}}},deps);
  assert.equal(result.masterVerified,true);
  assert.equal(result.settled,expected);assert.equal(result.skipped,2-expected);
 }
 assert.equal(buys.length,4);assert.equal(new Set(buys).size,4);assert.deepEqual(buys.sort(),records.sort());
});

test('managed demo broadcast pause during follower permission recheck prevents a broker buy',async()=>{
 const f=mock();let reads=0;
 const managed={...env,COPY_TRADING_MASTER_BROADCAST_CONTROLS:'true',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true'};
 const r=await executeDemoCopyFromMaster(args,{...f.deps,env:managed,query:async()=>{
  reads++;const active=reads<4;return {rows:[{master_account_id:'DOT100',account_type:'demo',revision:active?1:2,action:active?'start':'pause',state:active?'active':'paused',changed_at:new Date(now-1000)}]};
 }});
 assert.equal(r.settled,0);assert.equal(f.frames.filter(x=>x.buy).length,0);assert.ok(reads>=4);
});
