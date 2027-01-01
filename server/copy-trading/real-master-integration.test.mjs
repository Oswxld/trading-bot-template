import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRealMasterOrderHandler} from '../../api/copy-trading/real-master-order.mjs';
import {createCopyRoleHandler} from '../../server/copy-trading-http/role.mjs';
import {resolveManualPurchaseRoute,requiresManualMasterRoute} from '../../src/pages/manual-trader/manual-master-transport.mjs';
import {sealFollowerCredential} from './credential-vault.mjs';
import {REAL_MASTER_ORDER_CLAIM} from './master-order-claim.mjs';
import {REAL_COPY_CANDIDATES,REAL_COPY_OPEN,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT,REAL_COPY_SETTLEMENT} from './real-copy-orders.mjs';
const now=1800000000000;
const env={COPY_TRADING_REAL_MASTER_ENDPOINT:'true',COPY_TRADING_REAL_MASTER_TRANSPORT:'true',COPY_TRADING_REAL_ORDER_DISPATCH:'true',
 COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_ANALYSIS_MASTER_QUOTES:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',
 COPY_TRADING_PAT_APP_ID:'fixture-app',COPY_TRADING_CREDENTIAL_KEY:Buffer.alloc(32,7).toString('base64'),
 OAUTH_REDIRECT_URI:'https://trading.example.com/',CLIENT_ID:'fixture-oauth'};
const master='CR100',follower='CR200',recordId='12345678-1234-4234-8234-123456789abc',op='12345678-1234-4234-8234-123456789abd';
const payload={buy:'1',price:.5,parameters:{amount:.5,basis:'stake',currency:'USD',contract_type:'DIGITOVER',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}};
const masterToken='fixture-master-token',followerToken='fixture-real-follower-token';
const candidate={record_id:recordId,account_id:follower,currency:'USD',settings_revision:3,consent_revision:2,sizing_mode:'fixed',fixed_stake_minor:25,multiplier_minor:null,max_stake_minor:100};
function fixture({holdCandidates,onClose,flags={},blocked=false,wrongFollower=false,pauseAtSend=false,quoteChange={},missingQuoteBuy=false,contractType='DIGITOVER',payout,claimDelay=0}={}){
 const config={...env,...flags},frames=[],queries=[],used=new Set();let reservedId,wall=now;
 const envelope=sealFollowerCredential(followerToken,{recordId,accountId:follower,accountType:'real',currency:'USD',consentVersion:'copy-trading-consent-v1',revision:1},{env:config});
 const query=async(statement,args)=>{
  queries.push(statement);
  if(statement===REAL_MASTER_ORDER_CLAIM){
   const [operation_id,account_id,fingerprint,stake_minor,currency]=args;
   if(used.has(operation_id))return {rows:[]};used.add(operation_id);wall+=claimDelay;
   return {rows:[{operation_id,account_id,fingerprint,stake_minor,currency,account_type:'real'}]};
  }
  if(statement===REAL_COPY_CANDIDATES){await holdCandidates?.();return {rows:[candidate]};}
  if(statement===REAL_COPY_OPEN)return {rows:[]};
  if(statement===REAL_COPY_RESERVE){
   if(blocked)return {rows:[]};
   reservedId=args[0];return {rows:[{order_id:reservedId,record_id:recordId,follower_account_id:follower,master_account_id:master,currency:'USD',stake_minor:25,settings_revision:3,consent_revision:2}]};
  }
  if(statement===REAL_COPY_CREDENTIAL)return {rows:[{record_id:recordId,account_id:follower,account_type:'real',currency:'USD',
   consent_version:'copy-trading-consent-v1',credential_revision:1,credential_envelope:envelope}]};
  if(statement===REAL_COPY_CURRENT)return {rows:pauseAtSend?[]:[{order_id:reservedId}]};
  if(statement===REAL_COPY_RECEIPT)return {rows:[{order_id:reservedId,contract_id:'789',transaction_id:'987'}]};
  if(statement===REAL_COPY_SETTLEMENT)return {rows:[{order_id:reservedId,sell_transaction_id:'988',profit_minor:15}]};
  throw Error('unexpected fixture query');
 };
 const fetcher=async(url,opts)=>{
  const isMaster=opts.headers.Authorization==='Bearer '+masterToken;
  if(!isMaster){assert.equal(opts.headers.Authorization,'Bearer '+followerToken);assert.equal(opts.headers['Deriv-App-ID'],'fixture-app');}
  const a=isMaster?master:follower;
  if(url.endsWith('/accounts'))return Response.json({data:[{account_id:a,account_type:!isMaster&&wrongFollower?'demo':'real',currency:'USD'}]});
  assert.match(url,new RegExp('/'+a+'/otp$'));
  return Response.json({data:{url:'wss://api.derivws.com/trading/v1/options/ws/real?otp='+a}});
 };
 const socketFactory=url=>{
  const accountId=new URL(url).searchParams.get('otp'),isMaster=accountId===master;
  assert.match(url,/\/real\?/);
  class Socket extends EventTarget{
   send(raw){
    const req=JSON.parse(raw);frames.push({accountId,req});
    let reply;
    if(req.balance)reply={req_id:1,msg_type:'balance',balance:{loginid:accountId,currency:'USD',balance:100}};
    else if(req.proposal)reply={req_id:req.req_id,msg_type:'proposal',echo_req:req,proposal:{id:'server-proposal-987',ask_price:.5,payout:.95,spot_time:now/1000,spot:123.45,...quoteChange}};
    else if(req.buy&&req.buy!=='1'&&missingQuoteBuy)return;
    else if(req.buy)reply={req_id:req.req_id,msg_type:'buy',echo_req:req,buy:{contract_id:isMaster?123:789,transaction_id:isMaster?456:987,buy_price:isMaster?.5:.25,...(payout===undefined?{}:{payout})}};
    else if(req.proposal_open_contract)reply={req_id:1,msg_type:'proposal_open_contract',proposal_open_contract:isMaster?
      {contract_id:123,transaction_ids:{buy:456},currency:'USD',buy_price:'0.50',contract_type:contractType,underlying_symbol:'R_100',barrier:['DIGITOVER','DIGITMATCH'].includes(contractType)?'4':'123.45',purchase_time:now/1000}:
      {contract_id:789,transaction_ids:{buy:987,sell:988},currency:'USD',buy_price:'0.25',contract_type:contractType,underlying_symbol:'R_100',barrier:['DIGITOVER','DIGITMATCH'].includes(contractType)?'4':'123.45',purchase_time:now/1000,is_sold:1,status:'won',sell_price:'0.40',profit:'0.15'}};
    else throw Error('unexpected mock broker request');
    this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(reply)}));
   }close(){}
  }
  const s=new Socket();queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const makeHandler=createRealMasterOrderHandler({env:config,fetcher,makeDatabase:()=>({query,close:onClose}),socketFactory,clock:()=>wall,timeoutMs:500});
 const role=createCopyRoleHandler({env:config,fetcher});
 const send=(body,origin='https://trading.example.com')=>makeHandler(new Request('https://trading.example.com/api/copy-trading/real-master-order',{method:'POST',
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+masterToken,Origin:origin},body:JSON.stringify(body)}));
 const browserFetch=(path,opts)=>path.endsWith('/role')?role(new Request('https://trading.example.com'+path,{...opts,headers:{...opts.headers,Origin:'https://trading.example.com'}})):
  send(JSON.parse(opts.body));
 return {send,queries,frames,browserFetch,makeHandler};
}
const body={accountId:master,accountType:'real',operationId:op,simulated:false,payload};
test('real Manual Trader -> authenticated master route -> authorized follower reservation -> mocked broker purchase -> verified settlement',async()=>{
 const f=fixture();assert.equal(requiresManualMasterRoute({realEnabled:'true',mode:'real',simulated:false}),true);
 const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
 assert.equal(route.kind,'server');const buy=route.prepare(payload,op);
 assert.deepEqual(await buy(),{buy:{contract_id:'123',buy_price:0.5}});
 const purchases=f.frames.filter(x=>x.req.buy);
 assert.deepEqual(purchases.map(x=>[x.accountId,x.req.parameters.amount,x.req.parameters.barrier]),[[master,.5,'4'],[follower,.25,'4']]);
 assert.deepEqual(f.queries,[REAL_MASTER_ORDER_CLAIM,REAL_COPY_CANDIDATES,REAL_COPY_OPEN,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT,REAL_COPY_SETTLEMENT]);
 await assert.rejects(buy());const duplicate=await f.send(body);assert.equal(duplicate.status,503);
 assert.equal(f.frames.filter(x=>x.req.buy).length,2);
});
test('real Rise/Fall copies exact direction and tick duration through actual reservation and receipt paths (mock broker)',async()=>{
 for(const contractType of ['CALL','PUT']){
  const f=fixture({contractType});
  const {barrier,...parameters}=payload.parameters;
  const order={...payload,parameters:{...parameters,contract_type:contractType,duration:5}};
  const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
  const buy=route.prepare(order,op);
  assert.deepEqual(await buy(),{buy:{contract_id:'123',buy_price:.5}});
  const purchases=f.frames.filter(x=>x.req.buy);
  assert.deepEqual(purchases.map(x=>[x.accountId,x.req.parameters]),[
   [master,order.parameters],[follower,{...order.parameters,amount:.25}]]);
  assert.deepEqual(f.queries,[REAL_MASTER_ORDER_CLAIM,REAL_COPY_CANDIDATES,REAL_COPY_OPEN,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT,REAL_COPY_SETTLEMENT]);
  await assert.rejects(buy());
  assert.equal(f.frames.filter(x=>x.req.buy).length,2);
 }
});
test('default disabled, non-master, demo, simulated and foreign origin never send mock purchase',async()=>{
 for(const [flags,input,origin] of [[{COPY_TRADING_REAL_MASTER_ENDPOINT:'false'},body,undefined],[{}, {...body,accountId:follower},undefined],
  [{},{...body,accountType:'demo'},undefined],[{},{...body,simulated:true},undefined],[{},body,'https://other.example.com']]){
  const f=fixture({flags});assert.notEqual((await f.send(input,origin)).status,200);assert.equal(f.frames.filter(x=>x.req.buy).length,0);
 }
});
test('copying off, denied risk, mismatched follower and paused permission preserve master acknowledgement without follower purchase',async()=>{
 for(const options of [{flags:{COPY_TRADING_REAL_ORDER_DISPATCH:'false'}},{blocked:true},{wrongFollower:true},{pauseAtSend:true}]){
  const f=fixture(options),response=await f.send(body);
  assert.equal(response.status,200);const result=await response.json();assert.equal(result.accountType,'real');
  assert.deepEqual(f.frames.filter(x=>x.req.buy).map(x=>x.accountId),[master]);
  assert.equal(f.queries.includes(REAL_COPY_RECEIPT),false);
 }
});

const quote={ask:.5,payout:.95,quotedAt:now,tickEpoch:now/1000,spot:123.45};
test('server-owned quote -> exact proposal buy -> real follower risk reservation and broker receipt',async()=>{
 const f=fixture();
 const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
 const buy=route.prepare(payload,op,quote);
 assert.deepEqual(await buy(),{buy:{contract_id:'123',buy_price:.5}});
 const requests=f.frames.filter(x=>x.accountId===master).map(x=>x.req);
 assert.equal(requests[1].proposal,1);assert.equal(requests[1].barrier,'4');
 assert.deepEqual(requests[2],{buy:'server-proposal-987',price:.5,req_id:4});
 assert.equal(f.frames.filter(x=>x.accountId===follower&&x.req.buy).length,1);
 assert.ok(f.queries.includes(REAL_COPY_SETTLEMENT));
 await assert.rejects(buy());
});
test('multi-tick stake and original payout-basis server quotes copy actual master spend',async()=>{
 for(const payoutBasis of [false,true]){
  const f=fixture();
  const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
  const order={...payload,parameters:{...payload.parameters,duration:5}};
  const evidence={...quote,...(payoutBasis?{requestedPayout:.95}:{})};
  assert.deepEqual(await route.prepare(order,op,evidence)(),{buy:{contract_id:'123',buy_price:.5}});
  const masterQuote=f.frames.find(x=>x.accountId===master&&x.req.proposal).req;
  assert.equal(masterQuote.basis,payoutBasis?'payout':'stake');
  assert.equal(masterQuote.amount,payoutBasis?.95:.5);
  assert.equal(masterQuote.duration,5);
  const copied=f.frames.find(x=>x.accountId===follower&&x.req.buy).req;
  assert.deepEqual(copied.parameters,{...order.parameters,amount:.25});
  assert.ok(f.queries.includes(REAL_COPY_SETTLEMENT));
 }
});
test('payout quote with changed requested payout or changed broker payout never purchases',async()=>{
 for(const change of [{requested:.94,quoteChange:{}},{requested:.95,quoteChange:{payout:.94}}]){
  const f=fixture({quoteChange:change.quoteChange});
  const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
  await assert.rejects(route.prepare(payload,op,{...quote,requestedPayout:change.requested})());
  assert.equal(f.frames.filter(x=>x.req.buy).length,0);
 }
});
test('changed quote, spot, epoch or expired dispatch never buy or copy',async()=>{
 for(const [quoteChange,evidence] of [[{payout:.94},quote],[{ask_price:.49},quote],[{spot:123.46},quote],[{spot_time:now/1000+1},quote],[{}, {...quote,quotedAt:now-4001}]]){
  const f=fixture({quoteChange});
  const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
  await assert.rejects(route.prepare(payload,op,evidence)(),e=>e.staleSignal===true);
  assert.equal(f.frames.filter(x=>x.req.buy).length,0);
  assert.equal(f.queries.includes(REAL_COPY_RESERVE),false);
 }
});
test('lost quoted buy confirmation is never retried or converted to a direct buy',async()=>{
 const f=fixture({missingQuoteBuy:true});
 const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
 const buy=route.prepare(payload,op,quote);
 await assert.rejects(buy(),e=>!e.staleSignal);
 await assert.rejects(buy());
 assert.deepEqual(f.frames.filter(x=>x.req.buy).map(x=>x.req.buy),['server-proposal-987']);
 assert.equal(f.queries.includes(REAL_COPY_RESERVE),false);
});

test('fresh real Matches master entry returns exact payout and copies actual contract terms through existing consent path',async()=>{
 const f=fixture({contractType:'DIGITMATCH',payout:4.5});
 const order={...payload,parameters:{...payload.parameters,contract_type:'DIGITMATCH'}};
 const route=await resolveManualPurchaseRoute({accountId:master,mode:'real',getSessionToken:()=>masterToken,canSend:()=>true,fetcher:f.browserFetch});
 const send=route.prepare(order,op,undefined,{entry:{tickEpoch:now/1000},payoutReceipt:true});
 assert.deepEqual(await send(),{buy:{contract_id:'123',buy_price:.5,payout:4.5}});
 assert.deepEqual(f.frames.filter(x=>x.req.buy).map(x=>[x.accountId,x.req.parameters.contract_type,x.req.parameters.barrier]),[[master,'DIGITMATCH','4'],[follower,'DIGITMATCH','4']]);
});
test('expired source tick after durable claim is definitive no-purchase; duplicate claim cannot report a safe skip',async()=>{
 const f=fixture({contractType:'DIGITMATCH',claimDelay:2000});
 const order={...body,payload:{...payload,parameters:{...payload.parameters,contract_type:'DIGITMATCH'}},entry:{tickEpoch:now/1000}};
 const result=await f.send(order);assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{success:false,code:'MASTER_ENTRY_STALE',noPurchaseSent:true,operationId:op,accountId:master,accountType:'real',currency:'USD',retryAllowed:false,copyExecutionAuthorized:false});
 assert.deepEqual(f.queries,[REAL_MASTER_ORDER_CLAIM]);assert.equal(f.frames.filter(x=>x.req.buy).length,0);
 const duplicate=await f.send(order);assert.equal(duplicate.status,503);assert.equal(f.frames.filter(x=>x.req.buy).length,0);
});

test('stream returns the real master receipt before follower selection and keeps the ledger open until settlement', {timeout:3000}, async () => {
    const hold = Promise.withResolvers(), entered = Promise.withResolvers(), closed = Promise.withResolvers();
    let closes = 0, posts = 0;
    const f = fixture({
        holdCandidates: () => { entered.resolve(); return hold.promise; },
        onClose: () => { closes++; closed.resolve(); },
    });
    const fetcher = async (path, opts) => {
        if (path.endsWith('/role')) return f.browserFetch(path, opts);
        posts++;
        assert.equal(opts.headers.Accept, 'application/x-ndjson');
        const response = await f.makeHandler(new Request('https://trading.example.com' + path, {
            ...opts, headers: { ...opts.headers, Origin: 'https://trading.example.com' },
        }));
        assert.match(response.headers.get('content-type'), /^application\/x-ndjson/);
        return response;
    };
    const broadcast = { accountId: master, mode: 'real', revision: 0, isCurrent: () => true };
    const route = await resolveManualPurchaseRoute({ accountId: master, mode: 'real', getSessionToken: () => masterToken,
        canSend: () => true, fetcher, broadcast });
    const send = route.prepare(payload, op);
    const buy = send();
    try {
        await entered.promise;
        assert.deepEqual(await buy, { buy: { contract_id: '123', buy_price: .5 } });
        assert.equal(closes, 0);
        assert.deepEqual(f.frames.filter(x => x.req.buy).map(x => x.accountId), [master]);
        await assert.rejects(send(), /could not be confirmed/);
        assert.equal(posts, 1);
    } finally { hold.resolve(); }
    await closed.promise;
    assert.equal(closes, 1);
    assert.deepEqual(f.frames.filter(x => x.req.buy).map(x => x.accountId), [master, follower]);
    assert.ok(f.queries.includes(REAL_COPY_RECEIPT));
    assert.ok(f.queries.includes(REAL_COPY_SETTLEMENT));
});

test('a dropped receipt stream cannot repeat the master buy or bypass follower consent', {timeout:3000}, async () => {
    const closed = Promise.withResolvers(), hold = Promise.withResolvers();
    const f = fixture({ holdCandidates: () => hold.promise, onClose: closed.resolve, pauseAtSend: true, payout: .95 });
    const response = await f.makeHandler(new Request('https://trading.example.com/api/copy-trading/real-master-order', {
        method: 'POST', body: JSON.stringify(body), headers: {
            Origin: 'https://trading.example.com', 'Content-Type': 'application/json', Authorization: 'Bearer ' + masterToken,
            Accept: 'application/x-ndjson', 'X-Broadcast-Revision': '0',
        },
    }));
    const reader = response.body.getReader();
    const first = JSON.parse(new TextDecoder().decode((await reader.read()).value));
    assert.equal(first.type, 'master_receipt');
    assert.equal(first.buyPayout, .95);
    assert.equal(first.brokerContractVerified, false);
    await reader.cancel();
    hold.resolve();
    await closed.promise;
    assert.ok(f.queries.includes(REAL_COPY_CURRENT));
    assert.ok(!f.queries.includes(REAL_COPY_RECEIPT));
    assert.deepEqual(f.frames.filter(x => x.req.buy).map(x => x.accountId), [master]);
});
