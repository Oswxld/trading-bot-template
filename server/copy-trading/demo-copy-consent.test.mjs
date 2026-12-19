import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoCopyConsent,DEMO_COPY_STATUS,DEMO_COPY_CONTROL,DEMO_COPY_CONSENT_VERSION} from './demo-copy-consent.mjs';
const recordId='12345678-1234-4234-8234-123456789abc';
const env={COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100'};
const args={accountId:'DOT200',accountType:'demo',recordId,accessToken:'fixture-access'};
const start={...args,action:'start',expectedRevision:0,expectedSettingsRevision:3,accepted:true,consentVersion:DEMO_COPY_CONSENT_VERSION};
const date='2026-01-01T00:00:00.000Z';
function mock({accountType='demo',settings=3,enrollment='pending'}={}){
 const calls=[],writes=[],accountCalls=[];
 let row={record_id:recordId,account_id:'DOT200',currency:'USD',enrollment_state:enrollment,settings_revision:settings,
  revision:null,action:null,state:null,consent_settings_revision:null,consent_version:null,changed_at:null};
 const fetcher=async(url,opts)=>{accountCalls.push(url);assert.equal(opts.method,'GET');return Response.json({data:[{account_id:'DOT200',account_type:accountType,currency:'USD'}]});};
 const query=async(statement,params)=>{
  calls.push([statement,params]);assert.deepEqual(params.slice(0,4),[recordId,'DOT200','USD','DOT100']);
  if(statement===DEMO_COPY_STATUS)return {rows:[row]};
  assert.equal(statement,DEMO_COPY_CONTROL);writes.push(params);
  const [revision,action,consent_settings_revision,consent_version]=params.slice(4);
  if(revision!==(row.revision??0)+1)throw Error('revision conflict');
  row={...row,revision,action,state:action==='pause'?'paused':action==='stop'?'stopped':'active',consent_settings_revision,consent_version,changed_at:date};
  return {rows:[row]};
 };
 return {deps:{env,fetcher,query},calls,writes,accountCalls,setSettings:n=>{row={...row,settings_revision:n}},revoke:()=>{row={...row,enrollment_state:'revoked',settings_revision:null}}};
}
test('stored PAT and settings do not grant demo consent before explicit opt-in',async()=>{
 const f=mock();
 const s=await demoCopyConsent({...args,action:'read'},f.deps);
 assert.equal(s.state,'inactive');assert.equal(s.consentCurrent,false);assert.equal(s.executionEnabled,false);
 assert.equal(f.writes.length,0);
});
test('explicit demo opt-in saves revision-scoped permission; pause and resume require latest revision',async()=>{
 const f=mock();
 const s=await demoCopyConsent(start,f.deps);
 assert.equal(s.state,'active');assert.equal(s.consentCurrent,true);assert.equal(s.executionEnabled,false);
 assert.deepEqual(f.writes[0].slice(4),[1,'start',3,DEMO_COPY_CONSENT_VERSION]);
 const p=await demoCopyConsent({...args,action:'pause',expectedRevision:1},f.deps);
 assert.equal(p.state,'paused');assert.equal(p.consentCurrent,false);
 await assert.rejects(demoCopyConsent({...start,action:'resume',expectedRevision:1},f.deps),{code:'DEMO_COPY_CONFLICT'});
 const r=await demoCopyConsent({...start,action:'resume',expectedRevision:2},f.deps);
 assert.equal(r.consentCurrent,true);assert.equal(r.revision,3);
 const stop=await demoCopyConsent({...args,action:'stop',expectedRevision:3},f.deps);
 assert.equal(stop.state,'stopped');assert.equal(stop.consentCurrent,false);
});
test('no silent consent migration; broker account type, settings, explicit acceptance and configuration are required',async()=>{
 for(const change of [{accepted:false},{consentVersion:'copy-trading-consent-v1'},{expectedSettingsRevision:2},{accountType:'real'},{accountId:'DOT100'}]){
  const f=mock();await assert.rejects(demoCopyConsent({...start,...change},f.deps));
  assert.equal(f.writes.length,0);
 }
 const d=mock({accountType:'real'});await assert.rejects(demoCopyConsent(start,d.deps),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 assert.equal(d.calls.length,0);
 const x=mock();await assert.rejects(demoCopyConsent(start,{...x.deps,env:{...env,COPY_TRADING_DEMO_CONTROLS:'false'}}),{code:'DEMO_COPY_UNAVAILABLE'});
 assert.equal(x.accountCalls.length,0);
});
test('changed settings and revoked credentials invalidate consent; stop remains possible',async()=>{
 const f=mock();await demoCopyConsent(start,f.deps);f.setSettings(4);
 const stale=await demoCopyConsent({...args,action:'read'},f.deps);
 assert.equal(stale.consentCurrent,false);
 await demoCopyConsent({...args,action:'pause',expectedRevision:1},f.deps);
 await demoCopyConsent({...start,action:'resume',expectedRevision:2,expectedSettingsRevision:4},f.deps);
 f.revoke();
 const revoked=await demoCopyConsent({...args,action:'read'},f.deps);assert.equal(revoked.consentCurrent,false);
 const stop=await demoCopyConsent({...args,action:'stop',expectedRevision:3},f.deps);
 assert.equal(stop.state,'stopped');
});
