import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBulkProfileHandler} from '../../server/copy-trading-http/bulk-profile.mjs';
import {createFollowerEnrollmentHandler} from '../../server/copy-trading-http/enroll.mjs';
import {createFollowerAuthorizationHandler} from '../../server/copy-trading-http/authorization.mjs';
import {createCopyRoleHandler} from '../../server/copy-trading-http/role.mjs';
import {BULK_SITE_READ} from './bulk-site-registry.mjs';
import {BULK_MASTER_READ,verifyBulkFollowerContext,bulkMasterScope,bulkMasterCurrent} from './bulk-master-context.mjs';
import {BULK_PROFILE_READ,BULK_PROFILE_REGISTER,BULK_PROFILE_LIST,BULK_PROFILE_UPDATE,BULK_PROFILE_DEACTIVATE,BULK_RELATIONSHIP_READ,BULK_BROADCAST_WRITE,BULK_PROFILE_LOCK} from './bulk-profile-queries.mjs';
import {PENDING_ENROLLMENT_INSERT} from './credential-store.mjs';
import {PENDING_ENROLLMENT_STATUS} from './follower-enrollment-status.mjs';
import {PENDING_ENROLLMENT_REVOKE} from './follower-revocation.mjs';
import {masterConfig} from './master-identity.mjs';
import {createCredentialDatabase} from './credential-database.mjs';
import {openFollowerCredential} from './credential-vault.mjs';
const id='11111111-1111-4111-8111-111111111111',role='ct_'+id.replaceAll('-',''),mid='22222222-2222-4222-8222-222222222222';
const env={COPY_TRADING_PROVIDER:'bulk',COPY_TRADING_SITE_ID:id,COPY_TRADING_DATABASE_ROLE:role,OAUTH_REDIRECT_URI:'https://site-a.example/',CLIENT_ID:'app-a',COPY_TRADING_PAT_APP_ID:'pat-a',COPY_TRADING_CREDENTIAL_KEY:Buffer.alloc(32,42).toString('base64'),
 COPY_TRADING_BULK_MANAGEMENT_ENABLED:'true',COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_REAL_ENROLLMENT_ENABLED:'true'};
function fixture(mode='demo'){
 const site={client_id:id,tenant_role:role,domain:'site-a.example',oauth_app_id:'app-a',pat_app_id:'pat-a',enabled:true};
 let profile=null,relationship=null,closed=0;
 const calls=[];
 const fetcher=async(url,opts)=>{
  assert.equal(url,'https://api.derivws.com/trading/v1/options/accounts');
  const token=opts.headers.Authorization,who=token==='Bearer master-token'?'MASTER':['Bearer follower-token','Bearer follower-pat'].includes(token)?'FOLLOWER':null;
  return Response.json({data:who?[{account_id:who,account_type:mode,currency:'USD',status:'active'}]:[]});
 };
 const query=async(sql,v)=>{
  calls.push(sql);
  if(sql===BULK_SITE_READ)return {rows:[site]};
  if(sql===BULK_MASTER_READ||sql===BULK_PROFILE_READ)return {rows:profile&&v[0]===profile.account_id&&v[1]===mode?[profile]:[]};
  if(sql===BULK_PROFILE_LIST)return {rows:profile?.active&&profile?.accepting_followers&&profile.account_type===v[0]?[profile]:[]};
  if(sql===BULK_RELATIONSHIP_READ)return {rows:relationship&&relationship.state==='pending'&&v[0]===relationship.account_id&&v[1]===mode?[{
   ...relationship,master_currency:profile.currency,master_id:profile.master_id,display_name:profile.display_name,active:profile.active,accepting_followers:profile.accepting_followers,is_default:false
  }]:[]};
  if(sql===BULK_PROFILE_REGISTER){
   profile={master_id:mid,account_id:v[0],account_type:v[1],currency:v[2],display_name:v[3],active:true,accepting_followers:false,is_default:false};return {rows:[profile]};
  }
  if(sql===BULK_PROFILE_UPDATE){profile={...profile,display_name:v[2],accepting_followers:v[3]};return {rows:[profile]};}
  if(sql===BULK_PROFILE_DEACTIVATE){profile={...profile,active:false,accepting_followers:false};return {rows:[profile]};}
  if(sql===PENDING_ENROLLMENT_INSERT){
   const [record_id,account_id,account_type,currency,master_account_id,consent_version,credential_revision,raw]=v;
   relationship={record_id,account_id,account_type,currency,master_account_id,consent_version,credential_revision,consent_at:new Date().toISOString(),state:'pending',execution_enabled:false,credential_envelope:JSON.parse(raw)};
   return {rows:[relationship]};
  }
  if(sql===PENDING_ENROLLMENT_STATUS)return {rows:relationship?.state==='pending'?[relationship]:[]};
  if(sql===PENDING_ENROLLMENT_REVOKE){relationship={...relationship,state:'revoked',credential_removed:true,credential_envelope:null,revoked_at:new Date().toISOString()};return {rows:[relationship]};}
  throw Error('unexpected query');
 };
 const deps={env,fetcher,makeDatabase:()=>({query,close:async()=>closed++})};
 const handlers={'bulk-profile':createBulkProfileHandler(deps),enroll:createFollowerEnrollmentHandler(deps),authorization:createFollowerAuthorizationHandler(deps),role:createCopyRoleHandler(deps)};
 const request=(path,token,body,origin='https://site-a.example')=>handlers[path](new Request('https://site-a.example/api/copy-trading/'+path,{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)}));
 const master=(action,extra={})=>request('bulk-profile','master-token',{action,accountId:'MASTER',accountType:mode,...extra});
 const follower=(action,extra={})=>request('bulk-profile','follower-token',{action,accountId:'FOLLOWER',accountType:mode,...extra});
 const enrollBody={accountId:'FOLLOWER',accountType:mode,masterAccountId:'MASTER',pat:'follower-pat',consent:{accepted:true,version:'copy-trading-consent-v1',accountId:'FOLLOWER',accountType:mode,masterAccountId:'MASTER'}};
 const enroll=(body=enrollBody)=>request('enroll','follower-token',body);
 return {site,deps,fetcher,query,calls,master,follower,enroll,enrollBody,request,relationship:()=>relationship,profile:()=>profile,closed:()=>closed};
}
for(const mode of ['demo','real'])test(mode+' profile registration, explicit directory listing, scoped enrollment, consent binding and role change after revocation',async()=>{
 const f=fixture(mode);
 const registered=await f.master('register',{displayName:'Master One'});assert.equal(registered.status,200);assert.equal((await registered.json()).workspace.profile.acceptingFollowers,false);
 assert.deepEqual((await (await f.follower('read',{search:'',offset:0})).json()).workspace.masters,[]);
 assert.equal((await f.enroll()).status,503);
 assert.equal((await f.master('update',{displayName:'Master One',acceptingFollowers:true})).status,200);
 const list=await (await f.follower('read',{search:'',offset:0})).json();assert.equal(list.workspace.masters[0].accountId,'MASTER');
 assert.equal((await f.enroll({...f.enrollBody,consent:{...f.enrollBody.consent,masterAccountId:'OTHER'}})).status,422);
 const selected=await f.enroll();assert.equal(selected.status,201);
 const registeredFollower=await selected.json(),rec=registeredFollower.enrollment.recordId;assert.equal(registeredFollower.enrollment.masterAccountId,'MASTER');assert.equal(JSON.stringify(registeredFollower).includes('follower-pat'),false);
 const scope=await verifyBulkFollowerContext({env,query:f.query,fetcher:f.fetcher,accountId:'FOLLOWER',accountType:mode,accessToken:'follower-token',recordId:rec});
 assert.deepEqual(masterConfig(scope),{[mode]:'MASTER'});assert.equal(bulkMasterScope(scope),undefined);assert.equal(await bulkMasterCurrent(scope,f.query),false);
 const r=f.relationship();assert.equal(r.master_account_id,'MASTER');
 assert.equal(openFollowerCredential(r.credential_envelope,{recordId:rec,accountId:'FOLLOWER',accountType:mode,currency:'USD',revision:1,consentVersion:'copy-trading-consent-v1'},{env:scope}),'follower-pat');
 assert.equal((await f.follower('register',{displayName:'Conflicting'})).status,409);
 const status=await f.request('authorization','follower-token',{action:'status',accountId:'FOLLOWER',accountType:mode});
 assert.equal((await status.json()).authorization.masterAccountId,'MASTER');
 assert.equal((await f.enroll()).status,503);
 const revoke=await f.request('authorization','follower-token',{action:'revoke',accountId:'FOLLOWER',accountType:mode,recordId:rec});assert.equal(revoke.status,200);
 assert.equal(f.relationship().credential_envelope,null);
 assert.equal((await f.follower('register',{displayName:'Now master'})).status,200);
 assert.ok(f.closed()>0);
});
test('site disabled, foreign origin, wrong account or disabled management never registers a profile',async()=>{
 const f=fixture();f.site.enabled=false;
 assert.equal((await f.master('register',{displayName:'No'})).status,503);
 f.site.enabled=true;
 assert.equal((await f.request('bulk-profile','master-token',{action:'register',accountId:'MASTER',accountType:'demo',displayName:'No'},'https://other.example')).status,403);
 assert.equal((await f.request('bulk-profile','follower-token',{action:'register',accountId:'MASTER',accountType:'demo',displayName:'No'})).status,403);
 assert.equal(f.calls.includes(BULK_PROFILE_REGISTER),false);
 const handler=createBulkProfileHandler({...f.deps,env:{...env,COPY_TRADING_BULK_MANAGEMENT_ENABLED:'false'},makeDatabase:()=>assert.fail('disabled management must not access DB')});
 assert.equal((await handler(new Request('https://site-a.example/api/copy-trading/bulk-profile',{method:'POST',headers:{origin:'https://site-a.example'}}))).status,503);
});
test('database adapter guards and locks profile changes, disallows arbitrary lock or legacy broadcast writes',async()=>{
 const safe={login_role:role,effective_role:role,restricted:true,store_member:true,isolated:true,rls_active:true,can_insert:true,no_mutations:true,revoke_columns_only:true,can_read:true,columns_safe:true};
 const calls=[];
 const db=createCredentialDatabase({env:{...env,COPY_TRADING_DATABASE_URL:'postgresql://'+role+':fixture@database.example:5432/postgres'},clientFactory:()=>({begin:async fn=>fn({unsafe:async(sql,args)=>{calls.push([sql,args]);return [safe];}}),end:async()=>{}})});
 await db.query(BULK_PROFILE_REGISTER,['MASTER','demo','USD','Name']);
 await db.query(BULK_BROADCAST_WRITE,['MASTER','demo',1,'start']);
 await db.query(BULK_PROFILE_DEACTIVATE,['MASTER','demo']);
 assert.equal(calls.filter(([sql])=>sql===BULK_PROFILE_LOCK).length,3);
 assert.ok(calls.find(([sql])=>sql===BULK_PROFILE_REGISTER));
 await assert.rejects(db.query(BULK_PROFILE_LOCK,['MASTER','demo']),{code:'CREDENTIAL_DATABASE_QUERY_DENIED'});
 const {MASTER_BROKER_BROADCAST_WRITE}=await import('./broker-master-broadcast.mjs');
 await assert.rejects(db.query(MASTER_BROKER_BROADCAST_WRITE,['MASTER','demo',1,'start']),{code:'CREDENTIAL_DATABASE_QUERY_DENIED'});
});
