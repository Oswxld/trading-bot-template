import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createFixtureEnvelope,createFixtureLifecycle} from './fixture-lifecycle.mjs';
import {createPostgresFixtureStore} from './postgres-fixture-store.mjs';
const namespace='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,7),binding='fixture:operator';
function harness(){
 let now=1800000000000;const rows=new Map();
 const query=async(sql,args)=>{
  const [site,hash,revision,phase]=args;const id=site+':'+hash;
  let r=rows.get(id);if(r&&Date.parse(r.expires_at)<=now){rows.delete(id);r=null;}
  if(sql.includes('.start_fixture(')){
   r={revision:randomUUID(),phase:'pending',created_at:new Date(now).toISOString(),updated_at:new Date(now).toISOString(),expires_at:new Date(now+revision*1000).toISOString()};
   rows.set(id,r);return {rows:[{revision:r.revision}]};
  }
  if(sql.includes('.get_fixture('))return {rows:r?[{...r}]:[]};
  if(sql.includes('.transition_fixture(')){
   const allowed={pending:'exchange',exchange:'session',session:'locked',locked:'session'};
   if(!r||r.revision!==revision||allowed[r.phase]!==phase)return {rows:[{revision:null}]};
   r.revision=randomUUID();r.phase=phase;return {rows:[{revision:r.revision}]};
  }
  if(sql.includes('.remove_fixture(')){const removed=!!r&&r.revision===revision;if(removed)rows.delete(id);return {rows:[{removed}]};}
  throw Error('unexpected statement');
 };
 const auth=async context=>context==='operator'?{authenticated:true,purpose:'synthetic-qa',binding}:context==='other'?{authenticated:true,purpose:'synthetic-qa',binding:'fixture:other'}:null;
 const worker=(site=namespace)=>createFixtureLifecycle({store:createPostgresFixtureStore({query,fixtureSiteId:site}),envelope:createFixtureEnvelope({key,namespace:site}),authenticate:auth,clock:()=>now});
 return {worker,rows,advance:ms=>{now+=ms;}};
}
test('synthetic lifecycle continues across independent workers and logout removes metadata',async()=>{
 const h=harness(),a=h.worker(),b=h.worker();
 const p=await a.begin('operator',true);
 const x=await b.exchange('operator',p.revision,p.proof);
 const s=await a.establish('operator',x.revision,x.proof);
 const l=await b.lock('operator',s.revision,s.proof);
 const u=await a.unlock('operator',l.revision,l.proof);
 assert.equal(u.phase,'session');assert.notEqual(u.revision,s.revision);
 assert.deepEqual(await b.logout('operator',u.revision,u.proof),{success:true});
 assert.equal(h.rows.size,0);
});
test('only one concurrent state transition wins; replay fails',async()=>{
 const h=harness(),a=h.worker(),b=h.worker(),p=await a.begin('operator',true);
 const r=await Promise.allSettled([a.exchange('operator',p.revision,p.proof),b.exchange('operator',p.revision,p.proof)]);
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(r.filter(x=>x.status==='rejected').length,1);
 await assert.rejects(a.exchange('operator',p.revision,p.proof),/QA_SESSION_STALE/);
});
test('operator authorization, namespace isolation, consent, tampering and expiry',async()=>{
 const h=harness(),a=h.worker();
 await assert.rejects(a.begin('anonymous',true),/QA_UNAUTHORIZED/);
 await assert.rejects(a.begin('operator',false),/QA_CONSENT_REQUIRED/);
 const p=await a.begin('operator',true);
 await assert.rejects(a.exchange('other',p.revision,p.proof),/QA_SESSION_STALE/);
 await assert.rejects(h.worker('22222222-2222-4222-8222-222222222222').exchange('operator',p.revision,p.proof),/QA_SESSION_STALE/);
 const damaged=Buffer.from(p.proof,'base64url');damaged[0]^=1;
 await assert.rejects(a.exchange('operator',p.revision,damaged.toString('base64url')),/QA_PROOF_INVALID/);
 h.advance(60001);
 await assert.rejects(a.exchange('operator',p.revision,p.proof),/QA_SESSION_STALE/);
});
test('envelope is bound to namespace, fixture, phase, revision and key; fresh nonce each time',()=>{
 const e=createFixtureEnvelope({key,namespace}),r=randomUUID(),a=e.seal(binding,r,'pending'),b=e.seal(binding,r,'pending');
 assert.notEqual(a,b);assert.equal(e.verify(binding,r,'pending',a),true);
 assert.equal(e.verify(binding,r,'exchange',a),false);
 assert.equal(e.verify('fixture:other',r,'pending',a),false);
 assert.equal(e.verify(binding,randomUUID(),'pending',a),false);
 assert.equal(createFixtureEnvelope({key:Buffer.alloc(32,8),namespace}).verify(binding,r,'pending',a),false);
 assert.equal(createFixtureEnvelope({key,namespace:'22222222-2222-4222-8222-222222222222'}).verify(binding,r,'pending',a),false);
 assert.throws(()=>e.seal('live-account',r,'pending'),/QA_CONTEXT_INVALID/);
});
