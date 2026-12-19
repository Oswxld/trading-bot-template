import {test} from 'node:test';
import assert from 'node:assert/strict';
import {masterConfig,verifyCopyRole} from './master-identity.mjs';
import {createCopyRoleHandler} from '../../server/copy-trading-http/role.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR123',COPY_TRADING_MASTER_DEMO_ACCOUNT:'VRTC456',OAUTH_REDIRECT_URI:'https://trading.example.com/'};
const accounts=[{account_id:'CR123',account_type:'real'},{account_id:'VRTC456',account_type:'demo'},{account_id:'CR789',account_type:'real'}];
const fixture=rows=>async (url,options)=>{
 assert.equal(url,'https://api.derivws.com/trading/v1/options/accounts');
 assert.equal(options.method,'GET');
 assert.equal(options.headers.Authorization,'Bearer fixture-token');
 assert.equal(options.redirect,'error');
 return Response.json({data:rows});
};
const role=(id,rows=accounts,settings=env)=>verifyCopyRole({accountId:id,accessToken:'fixture-token'},{env:settings,fetcher:fixture(rows)});
const request=(body={accountId:'CR123'},origin='https://trading.example.com',auth='Bearer fixture-token')=>new Request('https://trading.example.com/api/copy-trading/role',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:auth},body:JSON.stringify(body)});
test('configuration fails closed if one ID is missing or IDs collide',()=>{
 assert.equal(masterConfig({}),null);
 assert.equal(masterConfig({...env,COPY_TRADING_MASTER_DEMO_ACCOUNT:''}),null);
 assert.equal(masterConfig({...env,COPY_TRADING_MASTER_DEMO_ACCOUNT:'cr123'}),null);
 assert.equal(masterConfig({...env,COPY_TRADING_MASTER_REAL_ACCOUNT:'CR123_ADMIN_TEST'}),null);
 assert.deepEqual(masterConfig(env),{real:'CR123',demo:'VRTC456'});
});
test('only authenticated designated accounts receive master roles',async()=>{
 assert.deepEqual(await role('CR123'),{role:'master',accountType:'real'});
 assert.deepEqual(await role('VRTC456'),{role:'master',accountType:'demo'});
 assert.deepEqual(await role('CR789'),{role:'follower',accountType:'real'});
 await assert.rejects(role('CR123',accounts.slice(1)),{code:'ACCOUNT_NOT_VERIFIED'});
 await assert.rejects(role('CR123',accounts.concat(accounts[0])),{code:'ACCOUNT_NOT_VERIFIED'});
});
test('broker account type must match designated role and synthetic identities fail',async()=>{
 await assert.rejects(role('CR123',[{account_id:'CR123',account_type:'demo'}]),{code:'MASTER_TYPE_MISMATCH'});
 await assert.rejects(role('VRTC456',[{account_id:'VRTC456',account_type:'real'}]),{code:'MASTER_TYPE_MISMATCH'});
 await assert.rejects(role('CR123_ADMIN_TEST'),{code:'GENUINE_SESSION_REQUIRED'});
});
test('role endpoint uses fresh broker verification and cannot activate purchases',async()=>{
 const handle=createCopyRoleHandler({env,fetcher:fixture(accounts)});
 const response=await handle(request());
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'no-store');
 assert.deepEqual(await response.json(),{success:true,enabled:true,executionEnabled:false,enrollmentEnabled:false,role:'master',accountType:'real'});
 assert.equal((await handle(request({accountId:'CR789',role:'master'}))).status,400);
 assert.equal((await handle(request({accountId:'CR123'},'https://evil.example'))).status,403);
 assert.equal((await handle(request({accountId:'CR123'},'https://trading.example.com',''))).status,401);
});
test('unconfigured site never contacts broker; revoked token and outages fail closed',async()=>{
 const disabled=createCopyRoleHandler({env:{OAUTH_REDIRECT_URI:env.OAUTH_REDIRECT_URI},fetcher:()=>assert.fail('Unexpected network request')});
 assert.deepEqual(await (await disabled(request())).json(),{success:true,enabled:false,executionEnabled:false});
 const rejected=createCopyRoleHandler({env,fetcher:async()=>new Response(null,{status:401})});
 assert.equal((await rejected(request())).status,401);
 const offline=createCopyRoleHandler({env,fetcher:async()=>{throw Error('offline');}});
 assert.equal((await offline(request())).status,503);
});

test('manual route discovery is account-bound, demo-only and requires both flags',async()=>{
 const rows=accounts.concat({account_id:'DOT999',account_type:'demo'});
 for(const flags of [{},{COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true'},{COPY_TRADING_MASTER_DEMO_TRANSPORT:'true'},{COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true'}]){
  const handle=createCopyRoleHandler({env:{...env,...flags},fetcher:fixture(rows)});
  const master=await (await handle(request({accountId:'VRTC456'}))).json();
  assert.equal(master.accountId,'VRTC456');
  assert.equal(master.manualMasterOrderEnabled,Object.keys(flags).length===2);
  assert.equal(master.executionEnabled,false);
  const follower=await (await handle(request({accountId:'DOT999'}))).json();
  assert.equal(follower.accountId,'DOT999');assert.equal(follower.manualMasterOrderEnabled,false);
  const real=await (await handle(request({accountId:'CR123'}))).json();
  assert.equal(real.manualMasterOrderEnabled,undefined);
 }
});
