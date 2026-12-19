import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeServerMasterDemoOrder} from './server-master-demo-transport.mjs';
import {PAPER_FOLLOWER_CANDIDATES} from './paper-follower-routing.mjs';
const now=1797465600000;
const env={COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_DATABASE_ROLE:'ct_site_a'};
const args={accountId:'DOT100',accountType:'demo',simulated:false,operationId:'11111111-2222-4333-8444-555555555555',stakeMinor:50,terms:{contractType:'DIGITOVER',market:'R_100',duration:1,barrier:'4'}};
function fixture({wrongBalance=false,deny=false,missing=false}={}){
 const frames=[],claims=[],sockets=[];
 const fetcher=async(url,opts)=>Response.json(url.endsWith('/accounts')?{data:[{account_id:'DOT100',account_type:'demo',currency:'USD'}]}:{data:{url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture'}});
 const socketFactory=url=>{
  assert.match(url,/\/demo\?otp=fixture$/);
  class Socket extends EventTarget{
   closed=false;
   send(raw){
    const r=JSON.parse(raw);frames.push(r);
    const emit=d=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(d)}));
    if(r.balance)emit({req_id:1,msg_type:'balance',balance:{loginid:wrongBalance?'DOT999':'DOT100',currency:'USD',balance:100}});
    if(r.buy&&!missing)emit({req_id:2,msg_type:'buy',echo_req:r,buy:{contract_id:123,transaction_id:456,buy_price:0.5}});
    if(r.proposal_open_contract)emit({req_id:1,msg_type:'proposal_open_contract',proposal_open_contract:{contract_id:123,transaction_ids:{buy:456},currency:'USD',buy_price:'0.50',contract_type:'DIGITOVER',underlying_symbol:'R_100',barrier:'4',purchase_time:now/1000}});
   }
   close(){this.closed=true;}
  }
  const s=new Socket();sockets.push(s);queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const claimMasterOrder=async c=>{claims.push(c);return {...c,state:deny?'duplicate':'claimed'};};
 const query=async sql=>{assert.equal(sql,PAPER_FOLLOWER_CANDIDATES);return {rows:[]};};
 return {frames,claims,sockets,deps:{env,getAccessToken:()=> 'fixture-token',claimMasterOrder,query,fetcher,socketFactory,clock:()=>now,timeoutMs:100}};
}
test('server owns balance binding, exact claim, one buy and independent paper verification',async()=>{
 const f=fixture(),r=await executeServerMasterDemoOrder(args,f.deps);
 assert.equal(r.state,'purchase_response_correlated');assert.equal(r.contractId,'123');assert.equal(r.brokerContractVerified,true);
 assert.equal(r.copyExecutionAuthorized,false);assert.equal(r.retryAllowed,false);
 assert.equal(f.claims.length,1);assert.match(f.claims[0].fingerprint,/^[a-f0-9]{64}$/);
 assert.equal(f.frames.filter(x=>x.buy).length,1);
 assert.deepEqual(f.frames.map(x=>Object.keys(x)[0]),['balance','buy','proposal_open_contract']);
 assert.ok(f.sockets.every(s=>s.closed));
});
test('no buy without matching account balance or confirmed claim',async()=>{
 for(const options of [{wrongBalance:true},{deny:true}]){
  const f=fixture(options),r=await executeServerMasterDemoOrder(args,f.deps);
  assert.ok(['balance_identity_unverified','claim_not_confirmed'].includes(r.state));
  assert.equal(f.frames.filter(x=>x.buy).length,0);
 }
});
test('missing response never triggers second purchase',async()=>{
 const f=fixture({missing:true}),r=await executeServerMasterDemoOrder(args,{...f.deps,timeoutMs:20});
 assert.equal(r.state,'purchase_outcome_unknown');assert.equal(r.retryAllowed,false);
 assert.equal(f.frames.filter(x=>x.buy).length,1);assert.ok(f.sockets.every(s=>s.closed));
});
test('disabled configuration, real accounts, absent claim dependency and invalid terms fail before broker I/O',async()=>{
 const f=fixture();
 for(const [a,d] of [[args,{...f.deps,env:{...env,COPY_TRADING_MASTER_DEMO_TRANSPORT:''}}],[{...args,accountType:'real'},f.deps],[args,{...f.deps,claimMasterOrder:undefined}],[{...args,terms:{...args.terms,barrier:'9'}},f.deps]]){
  await assert.rejects(executeServerMasterDemoOrder(a,{...d,fetcher:()=>assert.fail('unexpected I/O')}));
 }
 assert.equal(f.frames.length,0);
});
test('recurring Demo dispatch takes precedence over legacy pilot and queries enrolled followers',async()=>{
 const {DEMO_COPY_CANDIDATES}=await import('./demo-copy-orders.mjs');
 const f=fixture();let queried=0;
 const result=await executeServerMasterDemoOrder(args,{...f.deps,env:{...env,COPY_TRADING_DEMO_CONTROLS:'true',
  COPY_TRADING_DEMO_ORDER_DISPATCH:'true',COPY_TRADING_DEMO_PILOT_ENABLED:'true',COPY_TRADING_PAT_APP_ID:'fixture-app'},
  query:async(sql,params)=>{assert.equal(sql,DEMO_COPY_CANDIDATES);assert.deepEqual(params,['DOT100','USD',now/1000]);queried++;return {rows:[]};}});
 assert.equal(result.state,'purchase_response_correlated');assert.equal(result.demoCopy.state,'complete');
 assert.equal(result.demoCopy.masterVerified,true);assert.equal(queried,1);assert.equal(result.paper,undefined);
});
