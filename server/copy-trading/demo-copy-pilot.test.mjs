import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createManualMasterOrderHandler} from '../../api/copy-trading/manual-master-order.mjs';
import {MASTER_ORDER_CLAIM} from './master-order-claim.mjs';

const now=1797465600000;
const master='DOT100',follower='DOT200';
const env={OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',
 COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:master,
 COPY_TRADING_DEMO_PILOT_ENABLED:'true',COPY_TRADING_ANALYSIS_MASTER_QUOTES:'true',COPY_TRADING_DEMO_PILOT_FOLLOWER_ACCOUNT:follower,
 COPY_TRADING_DEMO_PILOT_FOLLOWER_PAT:'fixture-follower-pat',COPY_TRADING_PAT_APP_ID:'fixture-app',
 COPY_TRADING_DEMO_PILOT_RUN_ID:'aaaabbbb-2222-4333-8444-555555555555',COPY_TRADING_DEMO_PILOT_STAKE_MINOR:'35'};
const body={accountId:master,accountType:'demo',simulated:false,operationId:'11111111-2222-4333-8444-555555555555',
 payload:{buy:'1',price:.5,parameters:{amount:.5,basis:'stake',contract_type:'DIGITOVER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}}};
const req=(operationId=body.operationId,quote,payload=body.payload)=>new Request('https://site.example/api/copy-trading/manual-master-order',{
 method:'POST',headers:{origin:'https://site.example','Content-Type':'application/json',Authorization:'Bearer fixture-master-token','sec-fetch-site':'same-origin'},body:JSON.stringify({...body,payload,operationId,...(quote?{quote}:{})})
});
function fixture(options={}){
 const frames=[],claims=new Set(),sockets=[],requests=[];
 const fetcher=async(url,opts)=>{
  const isFollower=opts.headers.Authorization==='Bearer fixture-follower-pat';
  assert.equal(opts.headers.Authorization,isFollower?'Bearer fixture-follower-pat':'Bearer fixture-master-token');
  if(isFollower)assert.equal(opts.headers['Deriv-App-ID'],'fixture-app');
  const id=isFollower?follower:master;requests.push({id,url});
  if(url.endsWith('/accounts'))return Response.json({data:[{account_id:id,account_type:isFollower&&options.realFollower?'real':'demo',currency:isFollower&&options.wrongCurrency?'EUR':'USD'}]});
  assert.match(url,new RegExp('/accounts/'+id+'/otp$'));
  return Response.json({data:{url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp='+id}});
 };
 const socketFactory=url=>{
  const who=new URL(url).searchParams.get('otp'),isFollower=who===follower;
  assert.ok([master,follower].includes(who));
  class Socket extends EventTarget{
   closed=false;
   send(raw){
    const r=JSON.parse(raw);frames.push({who,r});
    const emit=d=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(d)}));
    const contractId=isFollower?789:123,transactionId=isFollower?987:456;
    if(r.balance)emit({req_id:1,msg_type:'balance',balance:{loginid:isFollower&&options.wrongBalance?master:who,currency:'USD',balance:100}});
    if(r.proposal)emit({req_id:r.req_id,msg_type:'proposal',echo_req:r,proposal:{id:'server-demo-quote',ask_price:.5,payout:.95,spot_time:now/1000,spot:123.45,...options.quoteChange}});
    if(r.buy&&!(isFollower&&options.lostFollowerReply))emit({req_id:r.req_id,msg_type:'buy',echo_req:isFollower&&options.badEcho?{...r,price:2}:r,
      buy:{contract_id:contractId,transaction_id:transactionId,buy_price:isFollower ? .35 : .5,...(options.payout===undefined?{}:{payout:options.payout})}});
    if(r.proposal_open_contract)emit({req_id:1,msg_type:'proposal_open_contract',proposal_open_contract:{
     contract_id:(!isFollower&&options.badMaster)||(isFollower&&options.badFollowerLookup)?999:contractId,transaction_ids:{buy:transactionId},currency:'USD',
     buy_price:isFollower?'0.35':'0.50',contract_type:options.contractType||'DIGITOVER',underlying_symbol:'R_100',barrier:options.contractType&&options.contractType!=='DIGITMATCH'?'123.45':'4',purchase_time:now/1000,
     is_sold:0,status:'open'}});
   }
   close(){this.closed=true;}
  }
  const socket=new Socket();sockets.push(socket);queueMicrotask(()=>socket.dispatchEvent(new Event('open')));return socket;
 };
 const query=async(sql,values)=>{
  // No paper planner, paper ledger or paper session query is allowed.
  assert.equal(sql,MASTER_ORDER_CLAIM);
  const [operation_id,account_id,fingerprint,stake_minor,currency]=values;
  assert.equal(account_id,master);assert.equal(currency,'USD');
  assert.match(fingerprint,/^[a-f0-9]{64}$/);
  if(stake_minor===35&&options.claimFailure)throw Error('private database failure');
  if(claims.has(operation_id))return {rows:[]};
  claims.add(operation_id);return {rows:[{operation_id,account_id,fingerprint,stake_minor,currency,account_type:'demo'}]};
 };
 const run=createManualMasterOrderHandler({env:{...env,...options.env},fetcher,socketFactory,makeDatabase:()=>({query}),clock:()=>now,timeoutMs:50});
 const buys=who=>frames.filter(f=>f.who===who&&f.r.buy).map(f=>f.r);
 return {run,buys,claims,requests,sockets};
}
test('authenticated master request actually dispatches and independently verifies one demo follower buy',async()=>{
 const f=fixture(),r=await f.run(req()),json=await r.json();
 assert.equal(r.status,200);assert.equal(json.brokerContractVerified,true);
 assert.deepEqual(json.demoCopy,{state:'copied_verified',accountType:'demo',retryAllowed:false,masterVerified:true,contractId:'789',transactionId:'987',stakeMinor:35,currency:'USD',brokerContractVerified:true,settlementVerified:false});
 assert.equal(f.buys(master).length,1);assert.equal(f.buys(follower).length,1);
 assert.deepEqual(f.buys(follower)[0].parameters,{...body.payload.parameters,amount:.35});
 assert.equal(f.buys(follower)[0].price,.35);assert.equal(f.claims.size,2);
 assert.ok(f.sockets.every(s=>s.closed));assert.ok(!JSON.stringify(json).includes('fixture-follower-pat'));
 // A completely different master click still cannot dispatch another
 // follower buy under the same explicitly armed run ID.
 const second=await f.run(req('11111111-2222-4333-8444-555555555556'));
 assert.equal((await second.json()).demoCopy.state,'already_claimed');
 assert.equal(f.buys(master).length,2);assert.equal(f.buys(follower).length,1);
});
test('demo Rise/Fall copies exact direction and duration through the broker pilot without paper or duplicate buys',async()=>{
 for(const contractType of ['CALL','PUT']){
  const f=fixture({contractType});
  const {barrier,...parameters}=body.payload.parameters;
  const payload={...body.payload,parameters:{...parameters,contract_type:contractType,duration:5}};
  const r=await f.run(req(body.operationId,undefined,payload)),json=await r.json();
  assert.equal(r.status,200);assert.equal(json.demoCopy.state,'copied_verified');
  assert.deepEqual(f.buys(master)[0].parameters,payload.parameters);
  assert.deepEqual(f.buys(follower)[0].parameters,{...payload.parameters,amount:.35});
  assert.equal(f.claims.size,2);
  assert.equal(f.buys(master).length,1);assert.equal(f.buys(follower).length,1);
 }
});
test('invalid master or follower identity/balance, unsupported config or unknown claim never dispatches follower buy',async()=>{
 for(const options of [{badMaster:true},{realFollower:true},{wrongCurrency:true},{wrongBalance:true},{claimFailure:true},
   {env:{COPY_TRADING_DEMO_PILOT_STAKE_MINOR:'101'}},{env:{COPY_TRADING_DEMO_PILOT_FOLLOWER_ACCOUNT:master}},
   {env:{COPY_TRADING_DEMO_PILOT_FOLLOWER_PAT:'fixture-master-token'}}]){
  const f=fixture(options),r=await f.run(req()),json=await r.json();
  assert.equal(r.status,200);assert.notEqual(json.demoCopy.state,'copied_verified');
  assert.equal(f.buys(master).length,1);assert.equal(f.buys(follower).length,0);
 }
});
test('unknown follower outcome does not invalidate master response or allow a repeat purchase',async()=>{
 for(const options of [{lostFollowerReply:true},{badEcho:true},{badFollowerLookup:true}]){
  const f=fixture(options),r=await f.run(req()),json=await r.json();
  assert.equal(r.status,200);assert.ok(['outcome_unknown','copy_reconciliation_required'].includes(json.demoCopy.state));
  assert.equal(f.buys(follower).length,1);
  const second=await f.run(req('11111111-2222-4333-8444-555555555556'));
  assert.equal((await second.json()).demoCopy.state,'already_claimed');
  assert.equal(f.buys(follower).length,1);
 }
});

test('two simultaneous master purchases compete for a single durable pilot claim',async()=>{
 const f=fixture();
 const responses=await Promise.all([f.run(req()),f.run(req('11111111-2222-4333-8444-555555555556'))]);
 const states=await Promise.all(responses.map(async r=>(await r.json()).demoCopy.state));
 assert.deepEqual(states.sort(),['already_claimed','copied_verified']);
 assert.equal(f.buys(master).length,2);assert.equal(f.buys(follower).length,1);
});


const quote={ask:.5,payout:.95,quotedAt:now,tickEpoch:now/1000,spot:123.45};
test('demo quote buys the server proposal and copies through the genuine broker pilot',async()=>{
 const f=fixture(),r=await f.run(req(body.operationId,quote)),json=await r.json();
 assert.equal(r.status,200);assert.equal(json.demoCopy.state,'copied_verified');
 assert.deepEqual(f.buys(master),[{buy:'server-demo-quote',price:.5,req_id:4}]);
 assert.deepEqual(f.buys(follower)[0].parameters,{...body.payload.parameters,amount:.35});
});
test('demo multi-tick payout quote preserves original proposal basis and copies actual spend via follower pilot',async()=>{
 const f=fixture(),payload={...body.payload,parameters:{...body.payload.parameters,duration:5}};
 const response=await f.run(req(body.operationId,{...quote,requestedPayout:.95},payload)),json=await response.json();
 assert.equal(response.status,200);assert.equal(json.demoCopy.state,'copied_verified');
 assert.deepEqual(f.buys(master),[{buy:'server-demo-quote',price:.5,req_id:4}]);
 assert.deepEqual(f.buys(follower)[0].parameters,{...payload.parameters,amount:.35});
});
test('changed demo quote and disabled quote route never purchase',async()=>{
 for(const options of [{quoteChange:{spot_time:now/1000+1}},{env:{COPY_TRADING_ANALYSIS_MASTER_QUOTES:'false'}}]){
  const f=fixture(options);const response=await f.run(req(body.operationId,quote));
  assert.notEqual((await response.json()).success,true);assert.equal(f.buys(master).length,0);assert.equal(f.buys(follower).length,0);
 }
});

test('fresh demo Matches master entry exposes actual payout and reaches the existing broker pilot',async()=>{
 const f=fixture({contractType:'DIGITMATCH',payout:4.5});
 const order={...body,payload:{...body.payload,parameters:{...body.payload.parameters,contract_type:'DIGITMATCH'}},entry:{tickEpoch:now/1000}};
 const request=new Request('https://site.example/api/copy-trading/manual-master-order',{method:'POST',headers:{origin:'https://site.example','Content-Type':'application/json',Authorization:'Bearer fixture-master-token','sec-fetch-site':'same-origin'},body:JSON.stringify(order)});
 const result=await f.run(request);assert.equal(result.status,200);
 const j=await result.json();assert.equal(j.buyPayout,4.5);assert.equal(j.demoCopy.state,'copied_verified');
 assert.equal(f.buys(master).length,1);assert.equal(f.buys(follower).length,1);
 assert.equal(f.buys(follower)[0].parameters.contract_type,'DIGITMATCH');
});
