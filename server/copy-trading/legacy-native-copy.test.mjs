import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeCopyFilters,performNativeCopyAction} from './legacy-native-copy.mjs';
import {createNativeCopyHandler} from '../../api/copy-trading/native.mjs';
import {createCopyRoleHandler} from '../../server/copy-trading-http/role.mjs';
import {createManualMasterOrderHandler} from '../../api/copy-trading/manual-master-order.mjs';
import {createRealMasterOrderHandler} from '../../api/copy-trading/real-master-order.mjs';
import {executeDemoCopyFromMaster} from './demo-copy-dispatch.mjs';
import {executeRealCopyFromMaster} from './real-copy-dispatch.mjs';
import {executeDemoCopyPilot} from './demo-copy-pilot.mjs';
import {masterConfig} from './master-identity.mjs';
const env={COPY_TRADING_PROVIDER:'legacy-native',COPY_TRADING_LEGACY_APP_ID:'12345',COPY_TRADING_NATIVE_LINKS_ENABLED:'true',OAUTH_REDIRECT_URI:'https://fixture.example/'};
const own='fixture_own_token',master='fixture_master_read_token',existing='fixture_existing_read_token';
const start={action:'start',accountId:'CR200',masterAccountId:'CR100',masterToken:master,filters:{minTradeStake:.35,maxTradeStake:2,assets:['R_100'],tradeTypes:['DIGITOVER','DIGITDIFF']}};
const stop={action:'stop',accountId:'CR200',masterAccountId:'CR100'};
function fixture(options={}){
 const frames=[],sockets=[];
 let copying=options.following===true,allowed=options.allowed===true;
 class Socket extends EventTarget{
  readyState=0;
  close(){this.readyState=3;}
  send(raw){
   const m=JSON.parse(raw);frames.push({who:this.who,m});
   const name=Object.keys(m).find(k=>k!=='req_id');
   let value,error;
   if(name==='authorize'){
    this.who=m.authorize===master?'master':'own';
    const isMaster=this.who==='master';
    value={loginid:isMaster?(options.masterId??'CR100'):(options.ownId??'CR200'),currency:isMaster?(options.masterCurrency??'USD'):'USD',
      is_virtual:isMaster?(options.demoMaster?1:0):(options.demoOwn?1:0),
      scopes:isMaster?(options.masterScopes??['read']):(options.ownScopes??['read','trade','admin']),email:'secret@example.com'};
    if(options.rejectAuth&&!isMaster)error={code:'InvalidToken',message:own};
   }else if(name==='get_settings')value={allow_copiers:this.who==='master'?(options.masterDisabled?0:1):Number(allowed),email:'secret@example.com'};
   else if(name==='copytrading_list')value={copiers:[],traders:copying?[{loginid:'CR100',token:existing,assets:['R_100'],min_trade_stake:.35,max_trade_stake:2,trade_types:['DIGITOVER']}]:[]};
   else if(name==='copytrading_statistics')value={total_trades:22,copiers:2,trades_profitable:50,unexpectedSecret:master};
   else if(name==='copy_start'){copying=true;value=1;}
   else if(name==='copy_stop'){copying=false;value=1;}
   else if(name==='set_settings'){allowed=m.allow_copiers===1;value=1;}
   else assert.fail('Unexpected legacy command: '+name);
   if(options.dropChange&&['copy_start','set_settings','copy_stop'].includes(name))return;
   if(options.brokerError&&name==='copy_start')error={code:'InvalidStakeLimit',message:master};
   const emit=d=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(d)}));
   emit({req_id:m.req_id+100,msg_type:name,[name]:1}); // Ignore unrelated responses.
   emit({req_id:m.req_id,msg_type:name,[name]:value,echo_req:m,...(error?{error}:{})});
  }
 }
 const socketFactory=url=>{
  assert.equal(url,'wss://ws.derivws.com/websockets/v3?app_id=12345');
  const s=new Socket();sockets.push(s);
  queueMicrotask(()=>{s.readyState=1;s.dispatchEvent(new Event('open'));});
  return s;
 };
 return {frames,sockets,deps:{env,credential:own,socketFactory,timeoutMs:200},mutations:()=>frames.filter(({m})=>m.copy_start||m.copy_stop||m.set_settings)};
}
test('documented filters pass through unchanged; unsupported sizing and inverted bounds are rejected',()=>{
 assert.deepEqual(nativeCopyFilters(start.filters),{min_trade_stake:.35,max_trade_stake:2,assets:['R_100'],trade_types:['DIGITOVER','DIGITDIFF']});
 assert.deepEqual(nativeCopyFilters({assets:[],tradeTypes:[]}),{});
 for(const filters of [{fixedStake:.5},{multiplier:2},{maxTradeStake:'2'},{minTradeStake:2,maxTradeStake:1},{minTradeStake:2,maxTradeStake:2},{maxTradeStake:0},{assets:['invalid market']}])
  assert.throws(()=>nativeCopyFilters(filters));
});
test('native start verifies both accounts and only sends the documented subscription command',async()=>{
 const f=fixture();
 const result=await performNativeCopyAction(start,f.deps);
 assert.deepEqual(result,{accountId:'CR200',masterAccountId:'CR100',state:'started'});
 assert.equal(f.mutations().length,1);
 const {req_id,...wire}=f.mutations()[0].m;
 assert.ok(Number.isInteger(req_id));
 assert.deepEqual(wire,{copy_start:master,...nativeCopyFilters(start.filters)});
 assert.ok(f.sockets.every(s=>s.readyState===3));
 assert.equal(f.frames.filter(({m})=>m.authorize).length,2);
});
test('native start is rejected before a mutation for conflicting role, identity, scope, currency and demo',async()=>{
 for(const [options,code] of [
  [{allowed:true},'LEGACY_ROLE_CONFLICT'],[{following:true},'LEGACY_ALREADY_FOLLOWING'],
  [{ownId:'CR999'},'LEGACY_ACCOUNT_MISMATCH'],[{demoOwn:true},'LEGACY_REAL_ACCOUNT_REQUIRED'],
  [{demoMaster:true},'LEGACY_REAL_ACCOUNT_REQUIRED'],[{masterDisabled:true},'LEGACY_MASTER_NOT_ACCEPTING_COPIERS'],
  [{masterCurrency:'EUR'},'LEGACY_CURRENCY_MISMATCH'],[{masterScopes:['read','trade']},'LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED'],
  [{ownScopes:['read','trade']},'LEGACY_SCOPE_REQUIRED'],[{rejectAuth:true},'LEGACY_TOKEN_REJECTED']
 ]){
  const f=fixture(options);await assert.rejects(performNativeCopyAction(start,f.deps),{code});
  assert.equal(f.mutations().length,0);assert.ok(f.sockets.every(s=>s.readyState===3));
 }
});
test('native link activation disabled by default, stopping remains available using Deriv stored relationship',async()=>{
 const f=fixture({following:true});
 const deps={...f.deps,env:{...env,COPY_TRADING_NATIVE_LINKS_ENABLED:'false'}};
 await assert.rejects(performNativeCopyAction(start,deps),{code:'LEGACY_LINKS_DISABLED'});
 assert.equal(f.frames.length,0);
 assert.deepEqual(await performNativeCopyAction(stop,deps),{accountId:'CR200',masterAccountId:'CR100',state:'stopped'});
 assert.deepEqual(f.mutations().map(({m})=>m.copy_stop),[existing]);
 assert.equal(f.frames.filter(({m})=>m.authorize).length,1);
 assert.equal((await performNativeCopyAction(stop,deps)).state,'not_following');
 assert.equal(f.mutations().length,1);
});
test('role switching requires no active follows; broker acknowledges explicit changes',async()=>{
 const action={action:'set-allow-copiers',accountId:'CR200',allowCopiers:true};
 const f=fixture({following:true});
 await assert.rejects(performNativeCopyAction(action,f.deps),{code:'LEGACY_ROLE_CONFLICT'});
 await performNativeCopyAction(stop,f.deps);
 assert.equal((await performNativeCopyAction(action,f.deps)).allowCopiers,true);
 assert.equal((await performNativeCopyAction(action,f.deps)).changed,false);
 assert.equal((await performNativeCopyAction({...action,allowCopiers:false},f.deps)).allowCopiers,false);
 const demo=fixture({demoOwn:true});await assert.rejects(performNativeCopyAction(action,demo.deps),{code:'LEGACY_REAL_ACCOUNT_REQUIRED'});
});
test('master verifies its own separate read-only share token without returning or persisting either token',async()=>{
 const action={action:'verify-master-token',accountId:'CR200',masterToken:master};
 const f=fixture({allowed:true,masterId:'CR200'});
 const receipt=await performNativeCopyAction(action,f.deps);
 assert.deepEqual(receipt,{master:{accountId:'CR200',accountType:'real',currency:'USD'},readOnly:true});
 assert.equal(f.mutations().length,0);
 assert.equal(f.frames.filter(({m})=>m.authorize).length,2);
 assert.ok(f.sockets.every(s=>s.readyState===3));
 for(const secret of [own,master,'secret@example.com'])assert.ok(!JSON.stringify(receipt).includes(secret));
});
test('master share token verification refuses cross-account, privileged, disabled and virtual accounts',async()=>{
 const action={action:'verify-master-token',accountId:'CR200',masterToken:master};
 for(const [options,code] of [
  [{masterId:'CR999'},'LEGACY_ACCOUNT_MISMATCH'],
  [{masterCurrency:'EUR'},'LEGACY_ACCOUNT_MISMATCH'],
  [{masterScopes:['read','trade']},'LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED'],
  [{masterScopes:['read','admin']},'LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED'],
  [{masterDisabled:true},'LEGACY_MASTER_NOT_ACCEPTING_COPIERS'],
  [{allowed:false},'LEGACY_MASTER_NOT_ACCEPTING_COPIERS'],
  [{demoMaster:true},'LEGACY_REAL_ACCOUNT_REQUIRED'],
  [{demoOwn:true},'LEGACY_REAL_ACCOUNT_REQUIRED'],
  [{ownScopes:['read']},'LEGACY_SCOPE_REQUIRED']
 ]){
  const f=fixture({allowed:true,masterId:'CR200',...options});
  await assert.rejects(performNativeCopyAction(action,f.deps),{code});
  assert.equal(f.mutations().length,0);
 }
 const f=fixture({allowed:true});
 await assert.rejects(performNativeCopyAction({...action,masterToken:own},f.deps),{code:'LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED'});
 assert.equal(f.frames.filter(({m})=>m.authorize).length,1);
});
test('status and statistics never expose broker tokens, PII or unrecognized response fields',async()=>{
 const f=fixture({following:true});
 const status=await performNativeCopyAction({action:'status',accountId:'CR200'},f.deps);
 assert.deepEqual(status.traders,[{accountId:'CR100',minTradeStake:.35,maxTradeStake:2,assets:['R_100'],tradeTypes:['DIGITOVER']}]);
 const stats=await performNativeCopyAction({action:'statistics',accountId:'CR200',traderId:'CR100'},f.deps);
 assert.deepEqual(stats.statistics,{total_trades:22,copiers:2,trades_profitable:50});
 for(const result of [status,stats,await performNativeCopyAction({action:'connect'},f.deps)]){
  for(const secret of [own,master,existing,'secret@example.com'])assert.ok(!JSON.stringify(result).includes(secret));
 }
});
test('an uncertain mutation is not replayed; a broker rejection is surfaced without upstream text',async()=>{
 const f=fixture({dropChange:true});
 await assert.rejects(performNativeCopyAction(start,{...f.deps,timeoutMs:20}),{code:'LEGACY_CHANGE_UNCONFIRMED'});
 assert.equal(f.mutations().length,1);assert.ok(f.sockets.every(s=>s.readyState===3));
 const g=fixture({brokerError:true});
 await assert.rejects(performNativeCopyAction(start,g.deps),{code:'LEGACY_INVALID_STAKE_LIMIT',message:'LEGACY_INVALID_STAKE_LIMIT'});
 assert.equal(g.mutations().length,1);
});
const request=(body,path='/api/copy-trading/native',origin='https://fixture.example',token=own)=>new Request('https://fixture.example'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token,'sec-fetch-site':'same-origin'},body:JSON.stringify(body)});
test('same-origin endpoint checks credential and input before broker access; no tokens in JSON',async()=>{
 const f=fixture({following:true});
 const handle=createNativeCopyHandler(f.deps);
 assert.equal((await handle(request(start,'/api/copy-trading/native','https://evil.example'))).status,403);
 assert.equal((await handle(request(start,'/api/copy-trading/native','https://fixture.example',''))).status,401);
 assert.equal((await handle(request({...start,filters:{stakeMultiplier:2}}))).status,400);
 assert.equal(f.frames.length,0);
 const response=await handle(request({action:'status',accountId:'CR200'}));
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 assert.ok(!(await response.text()).includes(existing));
});
test('native provider excludes all custom purchase routes even with previous flags enabled',async()=>{
 const legacyFlags={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',
  COPY_TRADING_REAL_MASTER_ENDPOINT:'true',COPY_TRADING_REAL_MASTER_TRANSPORT:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',
  COPY_TRADING_REAL_ORDER_DISPATCH:'true',COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_DEMO_ORDER_DISPATCH:'true',COPY_TRADING_DEMO_CONTROLS:'true',
  COPY_TRADING_DEMO_PILOT_ENABLED:'true',COPY_TRADING_PAT_APP_ID:'fixture-app'};
 const settings={...legacyFlags,...env};
 const unexpected=()=>assert.fail('custom route accessed network or storage');
 assert.equal(masterConfig(settings),null);
 assert.deepEqual(masterConfig(legacyFlags),{real:'CR100',demo:'DOT100'});
 const deps={env:settings,fetcher:unexpected,socketFactory:unexpected,makeDatabase:unexpected,query:unexpected};
 const role=await (await createCopyRoleHandler(deps)(request({accountId:'CR100'},'/api/copy-trading/role'))).json();
 assert.deepEqual(role,{success:true,enabled:false,executionEnabled:false,provider:'legacy-native',nativeConnectionAvailable:true});
 for(const [handler,path] of [[createManualMasterOrderHandler,'manual-master-order'],[createRealMasterOrderHandler,'real-master-order']])
  assert.equal((await handler(deps)(request({},'/api/copy-trading/'+path))).status,503);
 for(const exec of [executeDemoCopyFromMaster,executeRealCopyFromMaster,executeDemoCopyPilot]){
  const result=await exec({},deps);
  assert.ok(['disabled_or_ineligible','not_configured'].includes(result.state));
 }
 const unselected=createNativeCopyHandler({env:legacyFlags,socketFactory:unexpected});
 assert.equal((await unselected(request({action:'connect'}))).status,403); // no origin configured
 assert.equal((await createNativeCopyHandler({env:{...legacyFlags,OAUTH_REDIRECT_URI:env.OAUTH_REDIRECT_URI},socketFactory:unexpected})(request({action:'connect'}))).status,503);
});
