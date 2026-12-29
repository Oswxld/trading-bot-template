import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planBulkBatches,correlateBulkTransactions,executeBulkCopyFromMaster} from './bulk-copy-dispatch.mjs';
import {verifyBulkMasterContext,discoverBulkRole,BULK_MASTER_READ} from './bulk-master-context.mjs';
import {BULK_SITE_READ} from './bulk-site-registry.mjs';
import {MASTER_BROKER_BROADCAST_READ} from './broker-master-broadcast.mjs';
import {masterConfig} from './master-identity.mjs';
const now=1710000000000,id='11111111-1111-4111-8111-111111111111',role='ct_'+id.replaceAll('-','');
const site={client_id:id,tenant_role:role,domain:'site-a.example',oauth_app_id:'app-a',pat_app_id:'pat-a',enabled:true};
const base={COPY_TRADING_PROVIDER:'bulk',COPY_TRADING_BULK_MANAGEMENT_ENABLED:'true',COPY_TRADING_DASHBOARD_ENABLED:'true',COPY_TRADING_SITE_ID:id,COPY_TRADING_DATABASE_ROLE:role,OAUTH_REDIRECT_URI:'https://site-a.example/',CLIENT_ID:'app-a',COPY_TRADING_PAT_APP_ID:'pat-a',COPY_TRADING_MASTER_BROADCAST_CONTROLS:'true',
 COPY_TRADING_BULK_DEMO_ENABLED:'true',COPY_TRADING_BULK_REAL_ENABLED:'true',
 COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_DEMO_ORDER_DISPATCH:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',
 COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_REAL_ORDER_DISPATCH:'true',COPY_TRADING_REAL_MASTER_ENDPOINT:'true',COPY_TRADING_REAL_MASTER_TRANSPORT:'true'};
const candidates=(n,stakeMinor=50)=>Array.from({length:n},(_,i)=>({accountId:'F'+i,currency:'USD',stakeMinor}));
const receipt=mode=>({accountType:mode,transportCorrelated:true,hint:{accountId:'MASTER',currency:'USD'},sentAt:now-100,observedAt:now-50});
async function fixture(mode,{count=205,fail=false,disableAfter=false,partial=false,deny=[]}={}){
 const state={enabled:true,active:true,requests:[],saved:[],reserved:new Set()};
 const query=async(sql,args)=>{
  if(sql===BULK_SITE_READ)return {rows:[{...site,enabled:state.enabled}]};
  if(sql===BULK_MASTER_READ)return {rows:args[0]==='MASTER'&&args[1]===mode?[{account_id:'MASTER',account_type:mode,currency:'USD',active:state.active}]:[]};
  if(sql===MASTER_BROKER_BROADCAST_READ)return {rows:[{master_account_id:'MASTER',account_type:mode,revision:1,state:'active',action:'start',changed_at:new Date(now-1000).toISOString()}]};
  throw Error('unexpected SQL');
 };
 const fetcher=async(url,opts)=>{
  if(url.endsWith('/accounts'))return {ok:true,json:async()=>({data:[{account_id:'MASTER',account_type:mode,currency:'USD'},{account_id:'OTHER',account_type:mode,currency:'USD'}]})};
  assert.equal(url,'https://api.derivws.com/trading/v1/options/contracts/bulk-purchase/'+mode);
  assert.equal(opts.headers['Deriv-App-ID'],'pat-a');
  assert.equal(opts.headers.Authorization,undefined);
  const body=JSON.parse(opts.body);state.requests.push(body);
  if(fail)throw Error('mock response lost');
  if(disableAfter)state.enabled=false;
  return {ok:true,json:async()=>({data:{transactions:body.accounts.map((a,i)=>({
   account_id:a.account_id,...(partial&&i===1?{error:{code:'fixture'}}:{contract_id:1000+Number(a.account_id.slice(1)),transaction_id:2000+Number(a.account_id.slice(1)),buy_price:body.contract_parameters.amount})
  })).reverse()}})};
 };
 const env=await verifyBulkMasterContext({env:base,query,accountId:'MASTER',mode,accessToken:'fixture',fetcher});
 const store={
  candidates:async()=>candidates(count),
  reconcile:async()=>{},
  reserve:async c=>{if(state.reserved.has(c.accountId))return null;state.reserved.add(c.accountId);return {...c,accountType:mode,market:'R_100',contractType:'DIGITOVER',duration:1,barrier:'7'};},
  credential:async r=>'fixture-'+r.accountId,
  stillAuthorized:async r=>!deny.includes(r.accountId),
  recordVerifiedReceipt:async(r,v)=>{assert.equal(r.accountId,v.accountId);state.saved.push(v);return {state:'confirmed'};}
 };
 const deps={env,query,fetcher,clock:()=>now,createStore:()=>store,verifyMaster:async()=>({brokerContractVerified:true}),verifyFollower:async ({reference})=>reference};
 return {state,query,fetcher,env,run:()=>executeBulkCopyFromMaster({receipt:receipt(mode),masterAccessToken:'fixture'},deps)};
}
test('batch grouping uses stake and currency and chunks without a 100-follower total cap',()=>{
 const rows=candidates(205);rows.push({accountId:'another',currency:'USD',stakeMinor:80},{accountId:'euro',currency:'EUR',stakeMinor:50});
 assert.deepEqual(planBulkBatches(rows).map(b=>b.length),[100,100,5,1,1]);
 assert.throws(()=>planBulkBatches([...rows,{...rows[0],accountId:'f0'}]));
});
test('scope must come from same-site registered master; disabled site and unregistered master fail closed',async()=>{
 const f=await fixture('demo',{count:2});
 assert.equal(masterConfig(base),null);
 assert.deepEqual(masterConfig(f.env),{demo:'MASTER'});
 assert.equal(masterConfig({...f.env}),null);
 assert.equal((await discoverBulkRole({env:base,query:f.query,accountId:'OTHER',accessToken:'fixture',fetcher:f.fetcher})).manualMasterOrderEnabled,false);
 await assert.rejects(verifyBulkMasterContext({env:base,query:f.query,accountId:'OTHER',mode:'demo',accessToken:'fixture',fetcher:f.fetcher}));
 f.state.enabled=false;assert.equal((await f.run()).state,'disabled_or_ineligible');assert.equal(f.state.requests.length,0);
});
for(const mode of ['demo','real'])test(mode+' sends 205 mocked followers in three requests and counts verified exact receipts only',async()=>{
 const f=await fixture(mode);
 const out=await f.run();assert.equal(out.confirmed,205);assert.deepEqual(f.state.requests.map(b=>b.accounts.length),[100,100,5]);
 assert.equal(f.state.requests[0].contract_parameters.barrier,'7');
 assert.equal(f.state.saved.length,205);
 assert.equal(JSON.stringify(out).includes('fixture'),false);
 await f.run();assert.equal(f.state.requests.length,3);
});
test('per-account failure and withdrawn consent do not invalidate or retry other copies',async()=>{
 const f=await fixture('demo',{count:4,partial:true,deny:['F3']});
 const out=await f.run();assert.equal(out.confirmed,2);assert.equal(out.reservedUnresolved,2);assert.equal(out.retryAllowed,false);
 assert.equal(f.state.requests.length,1);assert.equal(f.state.requests[0].accounts.length,3);
});
test('request timeout remains unresolved; no fallback or retry',async()=>{
 const f=await fixture('demo',{count:3,fail:true});
 const out=await f.run();assert.equal(out.confirmed,0);assert.equal(out.reservedUnresolved,3);assert.equal(f.state.requests.length,1);
 await f.run();assert.equal(f.state.requests.length,1);
});
test('site disabled mid-dispatch stops remaining batches but verifies submitted receipts',async()=>{
 const f=await fixture('demo',{disableAfter:true});
 const out=await f.run();assert.equal(out.confirmed,100);assert.equal(out.skipped,105);assert.equal(f.state.requests.length,1);
});
test('duplicates, missing or ambiguous IDs and wrong prices cannot become verified receipts',()=>{
 const ready=candidates(2).map(reservation=>({reservation}));
 const row={account_id:'F0',contract_id:100,transaction_id:200,buy_price:0.5};
 assert.equal(correlateBulkTransactions({data:{transactions:[row,row]}},ready).size,0);
 assert.equal(correlateBulkTransactions({data:{transactions:[{...row,buy_price:0.6}]}},ready).size,0);
 assert.equal(correlateBulkTransactions({data:{transactions:[row,{...row,account_id:'F1'}]}},ready).size,0);
});

import {createManualMasterOrderHandler} from '../../api/copy-trading/manual-master-order.mjs';
import {createRealMasterOrderHandler} from '../../api/copy-trading/real-master-order.mjs';
import {createCopyRoleHandler} from '../../server/copy-trading-http/role.mjs';
import {MASTER_ORDER_CLAIM,REAL_MASTER_ORDER_CLAIM} from './master-order-claim.mjs';
import {DEMO_COPY_CANDIDATES,DEMO_COPY_OPEN,DEMO_COPY_RESERVE,DEMO_COPY_CREDENTIAL,DEMO_COPY_CURRENT,DEMO_COPY_RECEIPT} from './demo-copy-orders.mjs';
import {REAL_COPY_CANDIDATES,REAL_COPY_OPEN,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT} from './real-copy-orders.mjs';
import {sealFollowerCredential} from './credential-vault.mjs';
for(const mode of ['demo','real'])for(const streaming of [false,true])test(mode+' registered master and encrypted follower via Bulk Purchase '+(streaming?'with an early receipt':'with JSON'),{timeout:4000},async()=>{
 const hold=Promise.withResolvers(),entered=Promise.withResolvers();
 const env={...base,COPY_TRADING_CREDENTIAL_KEY:Buffer.alloc(32,42).toString('base64')};
 const recordId='22222222-2222-4222-8222-222222222222',orderId='33333333-3333-4333-8333-333333333333';
 const frames=[],bulk=[],claims=new Set();
 const [claim,candidate,open,reserve,credential,current,save]=mode==='demo'?
  [MASTER_ORDER_CLAIM,DEMO_COPY_CANDIDATES,DEMO_COPY_OPEN,DEMO_COPY_RESERVE,DEMO_COPY_CREDENTIAL,DEMO_COPY_CURRENT,DEMO_COPY_RECEIPT]:
  [REAL_MASTER_ORDER_CLAIM,REAL_COPY_CANDIDATES,REAL_COPY_OPEN,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT];
 let envelope,saved=0;
 const query=async(sql,v)=>{
  if(sql===BULK_SITE_READ)return {rows:[site]};
  if(sql===BULK_MASTER_READ)return {rows:[{account_id:'MASTER',account_type:mode,currency:'USD',active:true}]};
  if(sql===MASTER_BROKER_BROADCAST_READ)return {rows:[{master_account_id:'MASTER',account_type:mode,revision:1,action:'start',state:'active',changed_at:new Date(now-1000).toISOString()}]};
  if(sql===claim){
   if(claims.has(v[0]))return {rows:[]};claims.add(v[0]);
   return {rows:[{operation_id:v[0],account_id:v[1],fingerprint:v[2],stake_minor:v[3],currency:v[4],account_type:mode}]};
  }
  if(sql===candidate)return {rows:[{record_id:recordId,account_id:'FOLLOWER',currency:'USD',settings_revision:1,consent_revision:1,sizing_mode:'fixed',fixed_stake_minor:75,multiplier_minor:null,max_stake_minor:100}]};
  if(sql===open)return {rows:[]};
  if(sql===reserve)return {rows:[{order_id:v[0],record_id:v[1],follower_account_id:'FOLLOWER',master_account_id:'MASTER',currency:'USD',stake_minor:v[8],settings_revision:1,consent_revision:1}]};
  if(sql===credential)return {rows:[{record_id:recordId,account_id:'FOLLOWER',account_type:mode,currency:'USD',consent_version:'copy-trading-consent-v1',credential_revision:1,credential_envelope:envelope}]};
  if(sql===current)return {rows:[{order_id:v[0]}]};
  if(sql===save){saved++;return {rows:[{order_id:v[0],contract_id:v[1],transaction_id:v[2]}]};}
  throw Error('unexpected query');
 };
 const fetcher=async(url,opts)=>{
  if(url.endsWith('/accounts'))return Response.json({data:[{account_id:opts.headers.Authorization==='Bearer fixture-follower'?'FOLLOWER':'MASTER',account_type:mode,currency:'USD'}]});
  if(url.endsWith('/otp'))return Response.json({data:{url:'wss://api.derivws.com/trading/v1/options/ws/'+mode+'?otp='+(url.includes('/FOLLOWER/')?'follower':'master')}});
  assert.equal(url,'https://api.derivws.com/trading/v1/options/contracts/bulk-purchase/'+mode);
  const body=JSON.parse(opts.body);bulk.push(body);
  if(streaming){entered.resolve();await hold.promise;}
  return Response.json({data:{transactions:[{account_id:'FOLLOWER',contract_id:124,transaction_id:457,buy_price:.75}]}});
 };
 const scoped=await verifyBulkMasterContext({env,query,accountId:'MASTER',mode,accessToken:'fixture-master',fetcher});
 envelope=sealFollowerCredential('fixture-follower',{recordId,accountId:'FOLLOWER',accountType:mode,currency:'USD',consentVersion:'copy-trading-consent-v1',revision:1},{env:scoped});
 const socketFactory=url=>{
  class Socket extends EventTarget {
   send(raw){
    const r=JSON.parse(raw),other=url.includes('otp=follower');frames.push({r,other});
    const emit=d=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(d)}));
    if(r.balance)emit({req_id:r.req_id,msg_type:'balance',balance:{loginid:'MASTER',currency:'USD',balance:100}});
    if(r.buy)emit({req_id:r.req_id,msg_type:'buy',echo_req:r,buy:{contract_id:123,transaction_id:456,buy_price:.5}});
    if(r.proposal_open_contract)emit({req_id:r.req_id,msg_type:'proposal_open_contract',proposal_open_contract:{contract_id:other?124:123,transaction_ids:{buy:other?457:456},currency:'USD',buy_price:other?'0.75':'0.50',is_sold:0,status:'open',contract_type:'DIGITOVER',underlying_symbol:'R_100',barrier:'7',purchase_time:now/1000}});
   }
   close(){}
  }
  const s=new Socket();queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const deps={env,fetcher,makeDatabase:()=>({query}),socketFactory,clock:()=>now,timeoutMs:100};
 const req=(path,body)=>new Request('https://site-a.example/api/copy-trading/'+path,{method:'POST',headers:{origin:'https://site-a.example','Content-Type':'application/json',Authorization:'Bearer fixture-master'},body:JSON.stringify(body)});
 const role=await (await createCopyRoleHandler(deps)(req('role',{accountId:'MASTER'}))).json();
 assert.equal(role.role,'master');assert.equal(role[mode==='demo'?'manualMasterOrderEnabled':'manualRealMasterOrderEnabled'],true);
 const body={accountId:'MASTER',accountType:mode,simulated:false,operationId:orderId,payload:{buy:'1',price:.5,parameters:{amount:.5,basis:'stake',contract_type:'DIGITOVER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'7'}}};
 const handler=mode==='demo'?createManualMasterOrderHandler(deps):createRealMasterOrderHandler(deps),path=mode==='demo'?'manual-master-order':'real-master-order';
 const request=revision=>{
  const r=req(path,body);
  if(streaming)r.headers.set('Accept','application/x-ndjson');
  if(revision!==undefined)r.headers.set('X-Broadcast-Revision',revision);
  return r;
 };
 for(const revision of [undefined,'0','2','01']){
  const stale=await handler(request(revision));
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).code,'BROADCAST_CHANGED');
 }
 assert.equal(claims.size,0);assert.equal(frames.length,0);assert.equal(bulk.length,0);
 const response=await handler(request('1'));assert.equal(response.status,200);
 if(streaming){
  const reader=response.body.getReader(),decode=new TextDecoder();
  try{
   await entered.promise;
   const first=JSON.parse(decode.decode((await reader.read()).value));
   assert.equal(first.type,'master_receipt');
   assert.equal(first.operationId,orderId);
   assert.equal(first.brokerContractVerified,false);
   assert.equal(first.contractId,'123');
   assert.equal(saved,0);
   assert.equal((await handler(request('1'))).status,503);
   assert.equal(bulk.length,1);
  }finally{hold.resolve();}
  const final=JSON.parse(decode.decode((await reader.read()).value));
  assert.equal(final.type,'copy_result');
  assert.equal(final.operationId,orderId);
  assert.equal(final.confirmed,1);
  assert.equal(final.brokerContractVerified,true);
  assert.doesNotMatch(JSON.stringify(final),/fixture-|FOLLOWER|credential/);
  assert.equal((await reader.read()).done,true);
 }else{
  const out=await response.json();assert.equal(out[mode+'Copy'].confirmed,1,JSON.stringify({out,frames,bulk:bulk.length,saved}));
 }
 assert.equal(saved,1);assert.equal(bulk.length,1);assert.equal(bulk[0].contract_parameters.amount,.75);
 assert.deepEqual(bulk[0].accounts,[{account_id:'FOLLOWER',token:'fixture-follower'}]);
 assert.equal(frames.filter(x=>x.r.buy).length,1);
 assert.equal(frames.filter(x=>x.other&&x.r.buy).length,0);
 assert.equal((await handler(request('1'))).status,503);assert.equal(bulk.length,1);
});
