import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createManualMasterOrderHandler} from '../../api/copy-trading/manual-master-order.mjs';
import {MASTER_ORDER_CLAIM} from './master-order-claim.mjs';
import {PAPER_FOLLOWER_CANDIDATES} from './paper-follower-routing.mjs';
const env={OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_DATABASE_ROLE:'ct_site_a'};
const now=1797465600000;
const body={accountId:'DOT100',accountType:'demo',simulated:false,operationId:'11111111-2222-4333-8444-555555555555',payload:{buy:'1',price:.5,parameters:{amount:.5,basis:'stake',contract_type:'DIGITOVER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}}};
const req=(data=body,{origin='https://site.example',url='https://site.example/api/copy-trading/manual-master-order',token='fixture-token',site='same-origin',raw}={})=>new Request(url,{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer '+token,'sec-fetch-site':site},body:raw??JSON.stringify(data)});
const never=()=>assert.fail('unexpected upstream I/O');
test('both flags default off; route, origin and account constraints apply before upstream I/O',async()=>{
 for(const flag of ['COPY_TRADING_MASTER_DEMO_TRANSPORT','COPY_TRADING_MANUAL_MASTER_ENDPOINT']){
  const run=createManualMasterOrderHandler({env:{...env,[flag]:''},makeDatabase:never,fetcher:never,socketFactory:never});
  assert.equal((await run(req())).status,503);
 }
 const run=createManualMasterOrderHandler({env,makeDatabase:never,fetcher:never,socketFactory:never});
 for(const opts of [{origin:'https://evil.example'},{site:'cross-site'},{url:'https://site.example/api/copy-trading/manual-master-order?x=1'}])
  assert.equal((await run(req(body,opts))).status,403);
 assert.equal((await run(req(body,{token:''}))).status,401);
 assert.equal((await run(req({...body,accountId:'DOT999'}))).status,403);
 for(const input of [{...body,accountType:'real'},{...body,simulated:true},{...body,operationId:'bad'},{...body,accountId:'DOT100_ADMIN_TEST'},{...body,token:'secret'},{...body,payload:{...body.payload,parameters:{...body.payload.parameters,barrier:'9'}}}]){
  assert.equal((await run(req(input))).status,400);
 }
 assert.equal((await run(req(body,{raw:' '.repeat(2049)}))).status,400);
});
function fixture({owner=true,currency='USD',missing=false,claimFailure=false}={}){
 const frames=[],claims=new Set(),sockets=[];
 let claimCount=0;
 const fetcher=async(url,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer fixture-token');
  return Response.json(url.endsWith('/accounts')?{data:owner?[{account_id:'DOT100',account_type:'demo',currency}]:[]}:{data:{url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture'}});
 };
 const socketFactory=url=>{
  assert.match(url,/\/demo\?otp=fixture$/);
  class Socket extends EventTarget{
   closed=false;
   send(raw){
    const r=JSON.parse(raw);frames.push(r);
    const emit=d=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(d)}));
    if(r.balance)emit({req_id:1,msg_type:'balance',balance:{loginid:'DOT100',currency:'USD',balance:100}});
    if(r.buy&&!missing)emit({req_id:2,msg_type:'buy',echo_req:r,buy:{contract_id:123,transaction_id:456,buy_price:.5}});
    if(r.proposal_open_contract)emit({req_id:1,msg_type:'proposal_open_contract',proposal_open_contract:{contract_id:123,transaction_ids:{buy:456},currency:'USD',buy_price:'0.50',contract_type:'DIGITOVER',underlying_symbol:'R_100',barrier:'4',purchase_time:now/1000}});
   }
   close(){this.closed=true;}
  }
  const s=new Socket();sockets.push(s);queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const query=async(sql,values)=>{
  if(sql===PAPER_FOLLOWER_CANDIDATES)return {rows:[]};
  assert.equal(sql,MASTER_ORDER_CLAIM);claimCount++;
  const [operation_id,account_id,fingerprint,stake_minor,currency]=values;
  assert.equal(operation_id,body.operationId);assert.equal(account_id,'DOT100');assert.equal(stake_minor,50);assert.equal(currency,'USD');
  assert.match(fingerprint,/^[a-f0-9]{64}$/);
  if(claimFailure)throw Error('fixture confidential error');
  if(claims.has(operation_id))return {rows:[]};
  claims.add(operation_id);return {rows:[{operation_id,account_id,fingerprint,stake_minor,currency,account_type:'demo'}]};
 };
 const deps={env,fetcher,socketFactory,makeDatabase:()=>({query}),clock:()=>now,timeoutMs:50};
 return {deps,frames,sockets,claimCount:()=>claimCount};
}
test('one authenticated demo buy, sanitized receipt, duplicate operation cannot buy again',async()=>{
 const f=fixture(),run=createManualMasterOrderHandler(f.deps);
 const response=await run(req());assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{success:true,operationId:body.operationId,accountId:'DOT100',accountType:'demo',currency:'USD',buyPrice:.5,contractId:'123',transactionId:'456',purchaseResponseCorrelated:true,brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false});
 const duplicate=await run(req());assert.equal(duplicate.status,503);assert.equal((await duplicate.json()).code,'MASTER_PURCHASE_UNCONFIRMED');
 assert.equal(f.frames.filter(r=>r.buy).length,1);assert.equal(f.claimCount(),2);
 assert.ok(f.sockets.every(s=>s.closed));
});
test('unverified ownership, currency mismatch and uncertain claim cannot send buy',async()=>{
 for(const options of [{owner:false},{currency:'EUR'},{claimFailure:true}]){
  const f=fixture(options),response=await createManualMasterOrderHandler(f.deps)(req());
  assert.equal(response.status,options.owner===false?403:503);
  const result=await response.json();assert.equal(result.retryAllowed,false);assert.ok(!JSON.stringify(result).includes('confidential'));
  assert.equal(f.frames.filter(r=>r.buy).length,0);
 }
});
test('lost purchase response is not retried or returned as success',async()=>{
 const f=fixture({missing:true}),run=createManualMasterOrderHandler(f.deps);
 const response=await run(req());assert.equal(response.status,503);
 assert.deepEqual(await response.json(),{success:false,code:'MASTER_PURCHASE_UNCONFIRMED',operationId:body.operationId,retryAllowed:false,copyExecutionAuthorized:false});
 assert.equal((await run(req())).status,503);
 assert.equal(f.frames.filter(r=>r.buy).length,1);
});

function streamRequest() {
    const request = req();
    request.headers.set('Accept', 'application/x-ndjson');
    request.headers.set('X-Broadcast-Revision', '0');
    return request;
}
test('demo sends one sanitized buy receipt then a separate copy result, never an early duplicate', async () => {
    const f = fixture();
    const run = createManualMasterOrderHandler({ ...f.deps, env: { ...env,
        COPY_TRADING_DEMO_CONTROLS: 'true', COPY_TRADING_DEMO_ORDER_DISPATCH: 'true' } });
    const response = await run(streamRequest());
    assert.match(response.headers.get('content-type'), /^application\/x-ndjson/);
    const text = await response.text();
    assert.doesNotMatch(text, /fixture-token|credential|Bearer|accessToken|wss:/i);
    const records = text.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(records.length, 2);
    assert.deepEqual(records[0], { type: 'master_receipt', success: true, operationId: body.operationId,
        accountId: 'DOT100', accountType: 'demo', currency: 'USD', buyPrice: .5, contractId: '123', transactionId: '456',
        purchaseResponseCorrelated: true, brokerContractVerified: false, retryAllowed: false, copyExecutionAuthorized: false });
    assert.equal(records[1].type, 'copy_result');
    assert.equal(records[1].operationId, body.operationId);
    const duplicate = await run(streamRequest());
    assert.equal(duplicate.status, 503);
    assert.equal((await duplicate.json()).retryAllowed, false);
    assert.equal(f.frames.filter(frame => frame.buy).length, 1);
});
test('unconfirmed demo orders and stale broadcasts keep ordinary error responses', async () => {
    for (const options of [{ missing: true }, { claimFailure: true }, { owner: false }, { currency: 'EUR' }, {}]) {
        const f = fixture(options);
        const request = streamRequest();
        if (!Object.keys(options).length) request.headers.set('X-Broadcast-Revision', '3');
        const response = await createManualMasterOrderHandler(f.deps)(request);
        assert.equal(response.ok, false);
        assert.match(response.headers.get('content-type'), /^application\/json/);
        assert.equal((await response.json()).retryAllowed, false);
        assert.equal(f.frames.filter(frame => frame.buy).length, options.missing ? 1 : 0);
    }
});
