import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeRealCopyFromMaster} from './real-copy-dispatch.mjs';
const now=1800000000000;
const env={COPY_TRADING_REAL_ORDER_DISPATCH:'true',COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_PAT_APP_ID:'fixture-app'};
const receipt={accountType:'real',transportCorrelated:true,observedAt:now,hint:{accountId:'CR100',currency:'USD'}};
const reservation={accountId:'CR200',accountType:'real',currency:'USD',stakeMinor:50,market:'R_100',contractType:'DIGITOVER',duration:1,barrier:'4',orderId:'fixture-order'};
function mock({allow=true,balance=100,accountType='real',receiptError=false,stillAllowed=true}={}){
 const calls=[],frames=[],urls=[];
 const candidate={accountId:'CR200'};
 const store={candidates:async()=>{calls.push('candidates');return [candidate]},reconcile:async()=>{calls.push('reconcile')},reserve:async()=>{calls.push('reserve');return allow?reservation:null},
  credential:async()=>{calls.push('credential');return 'fixture-pat'},stillAuthorized:async()=>{calls.push('recheck');return stillAllowed},
  recordVerifiedReceipt:async(r,verified)=>{calls.push('record');assert.equal(r,reservation);assert.equal(verified.accountType,'real');return {state:'settled'}}};
 const fetcher=async(u,o)=>{
  assert.equal(o.headers.Authorization,'Bearer fixture-pat');assert.equal(o.headers['Deriv-App-ID'],'fixture-app');urls.push(u);
  return Response.json(u.endsWith('/accounts')?{data:[{account_id:'CR200',account_type:accountType,currency:'USD'}]}:
   {data:{url:'wss://api.derivws.com/trading/v1/options/ws/real?otp=fixture'}});
 };
 const socketFactory=url=>{
  assert.match(url,/\/ws\/real\?/);
  class Socket extends EventTarget{
   send(raw){
    const m=JSON.parse(raw);frames.push(m);
    const reply=m.balance?{req_id:1,msg_type:'balance',balance:{loginid:'CR200',currency:'USD',balance}}:
      receiptError?{req_id:2,error:{code:'fixture'}}:{req_id:2,msg_type:'buy',buy:{contract_id:1234,transaction_id:4567,buy_price:0.5},echo_req:m};
    this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(reply)}));
   }
   close(){calls.push('close')}
  }
  const s=new Socket();queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const deps={env,query:async()=>{throw Error('fixture uses injected store only')},clock:()=>now,fetcher,socketFactory,timeoutMs:500,
  createStore:()=>store,verifyMaster:async()=>{calls.push('verifyMaster');return {brokerContractVerified:true}},
  verifyFollower:async(args)=>{calls.push('verifyFollower');assert.equal(args.accountType,'real');assert.equal(args.reference.contractId,'1234');assert.equal(args.reference.stakeMinor,50);return {accountType:'real',brokerContractVerified:true,settlementVerified:true}}};
 return {deps,calls,frames,urls};
}
const args={receipt,masterAccessToken:'fixture-master'};
test('default-off and non-real master cannot reach credential or broker socket',async()=>{
 const f=mock();const result=await executeRealCopyFromMaster(args,{...f.deps,env:{...env,COPY_TRADING_REAL_ORDER_DISPATCH:'false'}});
 assert.equal(result.state,'disabled_or_ineligible');assert.deepEqual(f.calls,[]);assert.deepEqual(f.frames,[]);
 const d=await executeRealCopyFromMaster({...args,receipt:{...receipt,accountType:'demo'}},f.deps);
 assert.equal(d.state,'disabled_or_ineligible');assert.deepEqual(f.calls,[]);
});
test('real broker adapter only sends after reservation, ownership, balance and permission recheck (mock only)',async()=>{
 const f=mock();const r=await executeRealCopyFromMaster(args,f.deps);
 assert.equal(r.settled,1);assert.equal(r.retryAllowed,false);
 assert.deepEqual(f.calls,['verifyMaster','candidates','reconcile','reserve','credential','recheck','close','verifyFollower','record']);
 assert.equal(f.frames.length,2);assert.equal(f.frames[1].parameters.amount,0.5);assert.equal(f.frames[1].parameters.barrier,'4');
 assert.match(f.urls[1],/CR200\/otp$/);
});
test('blocked reservations, mismatched mode, balance or revoked permission never submit mock purchase',async()=>{
 for(const options of [{allow:false},{accountType:'demo'},{balance:0},{stillAllowed:false}]){
  const f=mock(options);const r=await executeRealCopyFromMaster(args,f.deps);
  assert.equal(r.confirmed+r.settled,0);assert.equal(f.frames.filter(m=>m.buy).length,0);assert.equal(f.calls.includes('record'),false);
 }
});
test('ambiguous confirmation remains unresolved and never retries (mock only)',async()=>{
 const f=mock({receiptError:true});const r=await executeRealCopyFromMaster(args,f.deps);
 assert.equal(r.reservedUnresolved,1);assert.equal(f.frames.filter(m=>m.buy).length,1);assert.equal(r.retryAllowed,false);
 assert.equal(f.calls.includes('record'),false);
});

test('managed real broadcast pause during follower permission recheck prevents a broker buy',async()=>{
 const f=mock();let reads=0;
 const managed={...env,COPY_TRADING_MASTER_BROADCAST_CONTROLS:'true',COPY_TRADING_REAL_MASTER_TRANSPORT:'true',COPY_TRADING_REAL_MASTER_ENDPOINT:'true'};
 const r=await executeRealCopyFromMaster(args,{...f.deps,env:managed,query:async()=>{
  reads++;const active=reads<4;return {rows:[{master_account_id:'CR100',account_type:'real',revision:active?1:2,action:active?'start':'pause',state:active?'active':'paused',changed_at:new Date(now-1000)}]};
 }});
 assert.equal(r.settled,0);assert.equal(f.frames.filter(x=>x.buy).length,0);assert.ok(reads>=4);
});
