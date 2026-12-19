// Disposable CI PostgreSQL only. Broker calls are mocked account reads;
// no purchase endpoint or WebSocket is used by this test.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {createCredentialDatabase} from './credential-database.mjs';
import {createBulkProfileHandler} from '../../server/copy-trading-http/bulk-profile.mjs';
import {createCopyRoleHandler} from '../../server/copy-trading-http/role.mjs';
import {createFollowerEnrollmentHandler} from '../../server/copy-trading-http/enroll.mjs';
import {createFollowerAuthorizationHandler} from '../../server/copy-trading-http/authorization.mjs';
import {createCopySettingsHandler} from '../../server/copy-trading-http/settings.mjs';
import {createDemoConsentHandler} from '../../api/copy-trading/demo-consent.mjs';
import {createRealConsentHandler} from '../../api/copy-trading/real-consent.mjs';
import {createBrokerDashboardHandler} from '../../server/copy-trading-http/dashboard.mjs';
const site=(letter,uuid)=>{
 const role='ct_'+uuid.replaceAll('-','');
 return {COPY_TRADING_PROVIDER:'bulk',COPY_TRADING_SITE_ID:uuid,COPY_TRADING_DATABASE_ROLE:role,COPY_TRADING_DATABASE_URL:'postgresql://'+role+':fixture-only@localhost:5432/copy_trading_bulk_test',
  OAUTH_REDIRECT_URI:'https://site-'+letter+'.example/',CLIENT_ID:'app-'+letter,COPY_TRADING_PAT_APP_ID:'pat-'+letter,COPY_TRADING_CREDENTIAL_KEY:Buffer.alloc(32,letter==='a'?42:43).toString('base64'),
  COPY_TRADING_BULK_MANAGEMENT_ENABLED:'true',COPY_TRADING_DASHBOARD_ENABLED:'true',COPY_TRADING_MASTER_BROADCAST_CONTROLS:'true',
  COPY_TRADING_BULK_DEMO_ENABLED:'true',COPY_TRADING_BULK_REAL_ENABLED:'true',COPY_TRADING_REAL_ENROLLMENT_ENABLED:'true',
  COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_DEMO_ORDER_DISPATCH:'true',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',
  COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_REAL_ORDER_DISPATCH:'true',COPY_TRADING_REAL_MASTER_TRANSPORT:'true',COPY_TRADING_REAL_MASTER_ENDPOINT:'true'};
};
const a=site('a','11111111-1111-4111-8111-111111111111'),b=site('b','22222222-2222-4222-8222-222222222222');
const settings={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'1.00',maxConcurrent:2,stopLoss:'5.00',takeProfit:'5.00'};
for(const mode of ['demo','real'])test('disposable PostgreSQL '+mode+' registration through enrollment, consent, report, stop and switch roles',async()=>{
 const master='BULK'+mode.toUpperCase()+'MASTER',follower='BULK'+mode.toUpperCase()+'FOLLOWER';
 const fetcher=async(url,opts)=>{
  assert.equal(url,'https://api.derivws.com/trading/v1/options/accounts','Only mocked broker account lookups are allowed');
  const bearer=opts.headers.Authorization;
  const accountId=bearer==='Bearer fixture-master'?master:['Bearer fixture-follower','Bearer fixture-pat'].includes(bearer)?follower:null;
  return Response.json({data:accountId?[{account_id:accountId,account_type:mode,currency:'USD',status:'active'}]:[]});
 };
 const clients=[];
 const deps=env=>({env,fetcher,makeDatabase:opts=>{
  const db=createCredentialDatabase({...opts,clientFactory:(url,options)=>postgres(url,{...options,ssl:false})});clients.push(db);return db;
 }});
 const handlers=env=>({'bulk-profile':createBulkProfileHandler(deps(env)),role:createCopyRoleHandler(deps(env)),enroll:createFollowerEnrollmentHandler(deps(env)),authorization:createFollowerAuthorizationHandler(deps(env)),settings:createCopySettingsHandler(deps(env)),
  consent:(mode==='demo'?createDemoConsentHandler:createRealConsentHandler)(deps(env)),dashboard:createBrokerDashboardHandler(deps(env))});
 const h=handlers(a),other=handlers(b);
 const call=async(path,actor,body,{expected=200,env=a}={})=>{
  const accountId=actor==='master'?master:follower;
  const actual=path==='consent'?mode+'-consent':path,origin=new URL(env.OAUTH_REDIRECT_URI).origin;
  const handler=(env===a?h:other)[path],response=await handler(new Request(origin+'/api/copy-trading/'+actual,{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer fixture-'+actor},body:JSON.stringify(path==='role'?{accountId}:{accountId,accountType:mode,...body})}));
  const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));
  return result;
 };
 const profile=(actor,action,extra={},opts={})=>call('bulk-profile',actor,{action,...extra},opts);
 try{
  assert.equal((await profile('master','register',{displayName:'Fixture master'})).workspace.profile.active,true);
  await profile('master','update',{displayName:'Fixture master',acceptingFollowers:true});
  const listed=await profile('follower','read',{search:master,offset:0});
  assert.equal(listed.workspace.masters[0].accountId,master);
  assert.equal((await profile('follower','read',{search:master,offset:0},{env:b})).workspace.masters.length,0);
  const enrollment={masterAccountId:master,pat:'fixture-pat',consent:{accepted:true,version:'copy-trading-consent-v1',accountId:follower,accountType:mode,masterAccountId:master}};
  await call('enroll','follower',enrollment,{env:b,expected:503});
  const enrolled=await call('enroll','follower',enrollment,{expected:201}),recordId=enrolled.enrollment.recordId;
  assert.equal(enrolled.enrollment.masterAccountId,master);
  const followerProfile=await profile('follower','read',{search:'',offset:0});
  assert.equal(followerProfile.workspace.relationship.recordId,recordId);
  assert.equal(followerProfile.workspace.relationship.master.accountId,master);
  assert.equal((await call('authorization','follower',{action:'status'})).authorization.masterAccountId,master);
  await profile('follower','register',{displayName:'Conflicting role'},{expected:409});
  const saved=await call('settings','follower',{action:'save',recordId,currency:'USD',expectedRevision:0,settings});
  assert.equal(saved.configuration.revision,1);
  const consent=(action,expectedRevision,active=false)=>call('consent','follower',{action,recordId,expectedRevision,...(active?{expectedSettingsRevision:1,consentVersion:mode+'-copy-consent-v1',accepted:true}:{})});
  assert.equal((await consent('start',0,true)).control.state,'active');
  const broadcast=(command,expectedRevision)=>call('dashboard','master',{action:'broadcast',command,expectedRevision});
  assert.equal((await broadcast('start',0)).broadcast.state,'active');
  await profile('master','deactivate',{}, {expected:409});
  const report=await call('dashboard','master',{action:'dashboard',search:'',offset:0,tradeOffset:0});
  assert.equal(report.dashboard.summary.followers,1);assert.equal(report.dashboard.summary.activeFollowers,1);
  assert.equal(report.dashboard.followers[0].accountId,follower);
  const own=await call('dashboard','follower',{action:'dashboard',search:'',offset:0,tradeOffset:0});
  assert.equal(own.dashboard.followers[0].accountId,follower);
  assert.equal(own.dashboard.summary.copied,0);
  assert.equal((await consent('pause',1)).control.state,'paused');
  assert.equal((await consent('resume',2,true)).control.state,'active');
  assert.equal((await consent('stop',3)).control.state,'stopped');
  assert.equal((await broadcast('stop',1)).broadcast.state,'stopped');
  assert.equal((await profile('master','deactivate')).workspace.profile.active,false);
  const reactivated=await profile('master','register',{displayName:'Master again'});
  assert.equal(reactivated.workspace.profile.acceptingFollowers,false);
  assert.equal((await call('authorization','follower',{action:'revoke',recordId})).authorization.state,'revoked');
  assert.equal((await profile('follower','register',{displayName:'Former follower'})).workspace.profile.active,true);
  assert.equal((await call('role','follower')).role,'master');
 }finally{await Promise.all(clients.map(db=>db.close()));}
});
