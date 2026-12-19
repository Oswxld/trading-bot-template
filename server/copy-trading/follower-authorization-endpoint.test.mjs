import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFollowerAuthorizationHandler} from '../../server/copy-trading-http/authorization.mjs';
import {PENDING_ENROLLMENT_STATUS} from './follower-enrollment-status.mjs';
import {PENDING_ENROLLMENT_REVOKE} from './follower-revocation.mjs';
const env={OAUTH_REDIRECT_URI:'https://site.example/'};
const accountId='DOT200',accountType='demo',recordId='11111111-2222-4333-8444-555555555555';
const body={action:'status',accountId,accountType};
const token='fixture-oauth';
function request(payload=body,origin='https://site.example',auth='Bearer '+token,url='https://site.example/api/copy-trading/authorization'){
 return new Request(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:auth},body:typeof payload==='string'?payload:JSON.stringify(payload)});
}
function fixture({rows,accounts=[{account_id:accountId,account_type:accountType}],error=false}={}){
 const calls=[];
 const handle=createFollowerAuthorizationHandler({env,fetcher:async(url,options)=>{
  calls.push('broker');assert.equal(options.headers.Authorization,'Bearer '+token);return Response.json({data:accounts});
 },makeDatabase:()=>({query:async(sql,values)=>{
  calls.push('database');
  if(error)throw Error('secret fixture');
  if(sql===PENDING_ENROLLMENT_STATUS){assert.deepEqual(values,[accountId,accountType]);return {rows:rows??[{record_id:recordId,account_id:accountId,account_type:accountType,state:'pending',consent_version:'copy-trading-consent-v1',consent_at:'2026-12-17T00:00:00Z',execution_enabled:false,credential_envelope:'secret fixture'}]};}
  assert.equal(sql,PENDING_ENROLLMENT_REVOKE);assert.deepEqual(values,[recordId,accountId,accountType]);
  return {rows:rows??[{record_id:recordId,account_id:accountId,account_type:accountType,state:'revoked',revoked_at:'2026-12-17T01:00:00Z',execution_enabled:false,credential_removed:true}]};
 }})});
 return {handle,calls};
}
test('status is fresh, metadata-only and independent of enrollment or vault configuration',async()=>{
 const {handle,calls}=fixture();const response=await handle(request());
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 const raw=await response.text(),data=JSON.parse(raw);
 assert.equal(data.authorization.recordId,recordId);assert.equal(data.authorization.state,'pending');
 assert.equal(data.executionEnabled,false);assert.equal(raw.includes('secret fixture'),false);assert.deepEqual(calls,['broker','database']);
});
test('revoke exact record without PAT or encryption key',async()=>{
 const {handle,calls}=fixture();const response=await handle(request({...body,action:'revoke',recordId}));
 assert.equal(response.status,200);const data=await response.json();
 assert.equal(data.authorization.state,'revoked');assert.equal(data.authorization.credentialStored,false);assert.equal(data.authorization.brokerTokenRevoked,false);assert.deepEqual(calls,['broker','database']);
});
test('no pending record is not reported as a successful revocation',async()=>{
 const {handle}=fixture({rows:[]});
 for(const payload of [body,{...body,action:'revoke',recordId}]){
  const data=await (await handle(request(payload))).json();
  assert.equal(data.authorization.state,'not_pending');assert.equal(data.executionEnabled,false);
 }
});
test('rejects invalid origin, bearer, token intake, wrong mode, malformed or oversized requests',async()=>{
 const {handle,calls}=fixture();
 for(const req of [request(body,'https://evil.example'),request(body,undefined,'Basic bad'),request({...body,pat:'secret'}),request({...body,accountType:'live'}),request({...body,action:'revoke'}),request('x'.repeat(1025)),request({...body,accountId:'DOT200_ADMIN_TEST'})])assert.ok((await handle(req)).status>=400);
 assert.deepEqual(calls,[]);
});
test('unowned account or store failure never reports success',async()=>{
 const wrong=fixture({accounts:[]});assert.equal((await wrong.handle(request())).status,403);assert.deepEqual(wrong.calls,['broker']);
 const broken=fixture({error:true});const response=await broken.handle(request({...body,action:'revoke',recordId}));
 assert.equal(response.status,503);assert.equal((await response.text()).includes('secret fixture'),false);
});

