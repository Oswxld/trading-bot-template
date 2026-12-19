import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMasterPaperPipeline} from './master-paper-pipeline.mjs';
import {PAPER_FOLLOWER_CANDIDATES} from './paper-follower-routing.mjs';
import {PAPER_INTENT_INSERT} from './paper-copy-store.mjs';
const now=1797465600000;
const env={COPY_TRADING_DATABASE_ROLE:'ct_site_a',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const identity={accountId:'DOT100',accountType:'demo',currency:'USD',simulated:false};
const request=(req_id=1)=>({buy:'1',price:1.25,req_id,parameters:{amount:1.25,basis:'stake',contract_type:'DIGITOVER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}});
const response=(r=request())=>({msg_type:'buy',req_id:r.req_id,echo_req:r,buy:{contract_id:12345,transaction_id:67890,buy_price:1.25,currency:'USD'}});
const candidate={record_id:'11111111-2222-4333-8444-555555555555',account_id:'DOT200',account_type:'demo',master_account_id:'DOT100',currency:'USD',state:'pending',execution_enabled:false,settings_version:1,revision:1,sizing_mode:'fixed',fixed_stake_minor:50,multiplier_minor:null,max_stake_minor:200,max_concurrent:3,stop_loss_minor:1000,take_profit_minor:500};
const columns='intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at'.split(',');
function fixture({wrong=false,duplicate=false,writeError=false,hold=false}={}){
 let token='fixture-oauth',release;
 const calls=[],frames=[];
 const gate=hold?new Promise(resolve=>{release=resolve;}):Promise.resolve();
 const fetcher=async(url,opts)=>{
  calls.push(opts.method);assert.equal(opts.headers.Authorization,'Bearer fixture-oauth');
  await gate;
  return Response.json(url.endsWith('/accounts')?{data:[{account_id:'DOT100',account_type:'demo'}]}:{data:{url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture'}});
 };
 const socketFactory=()=>{
  class Socket extends EventTarget{
   send(raw){frames.push(JSON.parse(raw));this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({req_id:1,msg_type:'proposal_open_contract',proposal_open_contract:{contract_id:wrong?999:12345,transaction_ids:{buy:67890},currency:'USD',buy_price:1.25,contract_type:'DIGITOVER',underlying_symbol:'R_100',barrier:'4',purchase_time:now/1000}})}));}
   close(){}
  }
  const s=new Socket();queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 const query=async(sql,values)=>{
  calls.push(sql);
  if(sql===PAPER_FOLLOWER_CANDIDATES)return {rows:[candidate]};
  assert.equal(sql,PAPER_INTENT_INSERT);
  if(writeError)throw Error('secret fixture');
  return {rows:duplicate?[]:[{...Object.fromEntries(columns.map((key,i)=>[key,values[i]])),state:'paper_planned',paper_only:true,execution_authorized:false,website_origin_verified:false,full_parameters_verified:false,risk_reserved:false}]};
 };
 const pipeline=createMasterPaperPipeline({identity,env,clock:()=>now,getAccessToken:()=>token,fetcher,socketFactory,query});
 return {pipeline,calls,frames,release,changeToken:()=>{token='changed';}};
}
test('correlates request, independently verifies broker, selects followers and records paper only',async()=>{
 const f=fixture(),p=f.pipeline;
 assert.equal((await p.acceptReceived(response())).state,'unmatched');
 assert.equal(p.recordSent(request()),true);
 const result=await p.acceptReceived(response());
 assert.equal(result.state,'paper_complete');assert.equal(result.recorded,1);
 assert.equal(result.executionAuthorized,false);assert.equal(result.paperOnly,true);
 assert.equal(result.websiteOriginVerified,false);assert.equal(result.fullParametersVerified,false);
 assert.deepEqual(f.calls,['GET','POST',PAPER_FOLLOWER_CANDIDATES,PAPER_INTENT_INSERT]);
 assert.deepEqual(f.frames,[{proposal_open_contract:1,contract_id:12345,req_id:1}]);
 assert.equal((await p.acceptReceived(response())).state,'unmatched');
});
test('broker mismatch prevents all follower database calls',async()=>{
 const f=fixture({wrong:true});f.pipeline.recordSent(request());
 assert.equal((await f.pipeline.acceptReceived(response())).state,'pipeline_unavailable');
 assert.deepEqual(f.calls,['GET','POST']);
});
test('duplicate and uncertain writes are counted, never retried',async()=>{
 for(const [opts,state,key] of [[{duplicate:true},'paper_complete','duplicates'],[{writeError:true},'partial_unknown','unknown']]){
  const f=fixture(opts);f.pipeline.recordSent(request());
  const result=await f.pipeline.acceptReceived(response());
  assert.equal(result.state,state);assert.equal(result[key],1);
  assert.equal(f.calls.filter(x=>x===PAPER_INTENT_INSERT).length,1);
 }
});
test('busy observations are consumed and close prevents subsequent database operations',async()=>{
 const f=fixture({hold:true}),p=f.pipeline;
 p.recordSent(request());const first=p.acceptReceived(response());
 p.recordSent(request(2));
 assert.equal((await p.acceptReceived(response(request(2)))).state,'busy_skipped');
 p.close();f.release();
 assert.equal((await first).state,'session_changed');
 assert.ok(!f.calls.includes(PAPER_FOLLOWER_CANDIDATES));
 assert.equal((await p.acceptReceived(response())).state,'closed');
});
test('token change invalidates in-flight batch before follower selection',async()=>{
 const f=fixture({hold:true});f.pipeline.recordSent(request());
 const work=f.pipeline.acceptReceived(response());f.changeToken();f.release();
 assert.equal((await work).state,'session_changed');
 assert.ok(!f.calls.includes(PAPER_FOLLOWER_CANDIDATES));
});
