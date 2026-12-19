import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCopySettingsHandler} from '../../server/copy-trading-http/settings.mjs';
import {COPY_SETTINGS_READ,COPY_SETTINGS_INSERT,COPY_SETTINGS_UPDATE} from './copy-settings-store.mjs';
const env={OAUTH_REDIRECT_URI:'https://site.example/'};
const accountId='DOT200',accountType='demo',recordId='11111111-2222-4333-8444-555555555555',accessToken='fixture-oauth';
const identity={recordId,accountId,accountType};
const read={action:'read',...identity};
const settings={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'2.00',maxConcurrent:3,stopLoss:'10.00',takeProfit:'5.00'};
const save={action:'save',...identity,currency:'USD',expectedRevision:0,settings};
const row={record_id:recordId,currency:'USD',settings_version:1,revision:1,sizing_mode:'fixed',fixed_stake_minor:50,multiplier_minor:null,max_stake_minor:200,max_concurrent:3,stop_loss_minor:1000,take_profit_minor:500,updated_at:'2026-12-17T00:00:00Z'};
function req(payload=read,{origin='https://site.example',authorization='Bearer '+accessToken,url='https://site.example/api/copy-trading/settings',site='same-origin',contentType='application/json',method='POST'}={}){
 return new Request(url,{method,headers:{Origin:origin,Authorization:authorization,'Sec-Fetch-Site':site,'Content-Type':contentType},...(method==='POST'?{body:typeof payload==='string'?payload:JSON.stringify(payload)}:{})});
}
function fixture({rows,accounts=[{account_id:accountId,account_type:accountType,currency:'USD'}],error=false}={}){
 const calls=[];
 const handler=createCopySettingsHandler({env,fetcher:async(url,options)=>{
  calls.push('broker');assert.equal(options.headers.Authorization,'Bearer '+accessToken);assert.equal(options.method,'GET');
  return Response.json({data:accounts});
 },makeDatabase:()=>({query:async(sql,values)=>{
  calls.push(sql);
  if(error)throw Error('secret fixture');
  assert.deepEqual(values.slice(0,4),[recordId,accountId,accountType,'USD']);
  if(sql===COPY_SETTINGS_READ)return {rows:rows??[row]};
  assert.ok([COPY_SETTINGS_INSERT,COPY_SETTINGS_UPDATE].includes(sql));
  return {rows:rows??[{...row,revision:sql===COPY_SETTINGS_INSERT?1:2}]};
 }})});
 return {handler,calls};
}
test('reads verified saved preferences with no-store and disabled execution',async()=>{
 const {handler,calls}=fixture(),r=await handler(req());
 assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 const data=await r.json();
 assert.deepEqual(data.configuration.settings,settings);assert.equal(data.configuration.revision,1);
 assert.equal(data.executionEnabled,false);assert.equal(data.configuration.executionAuthorized,false);
 assert.deepEqual(calls,['broker',COPY_SETTINGS_READ]);
});
test('creates and updates only the requested settings revision',async()=>{
 for(const revision of [0,1]){
  const {handler,calls}=fixture();
  const r=await handler(req({...save,expectedRevision:revision}));
  assert.equal(r.status,200);const data=await r.json();
  assert.equal(data.configuration.revision,revision+1);
  assert.equal(data.executionEnabled,false);
  assert.deepEqual(calls,['broker',revision?COPY_SETTINGS_UPDATE:COPY_SETTINGS_INSERT]);
 }
});
test('stale settings and revoked enrollment return conflicts, never retry automatically',async()=>{
 const {handler,calls}=fixture({rows:[]});
 for(const body of [read,save]){
  const r=await handler(req(body));assert.equal(r.status,409);
  assert.equal((await r.json()).code,body.action==='read'?'SETTINGS_ENROLLMENT_UNAVAILABLE':'SETTINGS_CONFLICT');
 }
 assert.equal(calls.length,4);
});
test('rejects untrusted origins, malformed payloads, unknown fields, activation, and simulated accounts',async()=>{
 const {handler,calls}=fixture();
 for(const request of [
  req(read,{origin:'https://evil.example'}),req(read,{site:'cross-site'}),req(read,{authorization:'Basic bad'}),req(read,{method:'GET'}),
  req(read,{contentType:'text/plain'}),req(read,{url:'https://site.example/api/copy-trading/settings?recordId=bad'}),
  req('x'.repeat(4097)),req({...read,recordId:'bad'}),req({...read,accountId:'DOT200_ADMIN_TEST'}),
  req({...read,action:'start'}),req({...save,executionEnabled:true}),req({...save,expectedRevision:-1})
 ])assert.ok((await handler(request)).status>=400);
 assert.deepEqual(calls,[]);
});
test('invalid settings return safe field errors without touching database or broker',async()=>{
 const {handler,calls}=fixture();
 const r=await handler(req({...save,settings:{...settings,maxConcurrent:101}}));
 assert.equal(r.status,422);const data=await r.json();
 assert.equal(data.fieldErrors.maxConcurrent,'INVALID_CONCURRENCY_LIMIT');assert.equal(data.executionEnabled,false);
 assert.deepEqual(calls,[]);
});
test('wrong ownership, currency, and database outages fail closed without raw errors',async()=>{
 const wrong=fixture({accounts:[]});assert.equal((await wrong.handler(req())).status,403);assert.deepEqual(wrong.calls,['broker']);
 const currency=fixture();assert.equal((await currency.handler(req({...save,currency:'EUR'}))).status,409);assert.deepEqual(currency.calls,['broker']);
 const broken=fixture({error:true}),r=await broken.handler(req(save));
 assert.equal(r.status,503);assert.equal((await r.text()).includes('secret fixture'),false);
});

