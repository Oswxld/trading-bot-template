import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresFixtureStore} from './postgres-fixture-store.mjs';
const site='11111111-1111-4111-8111-111111111111',rev='22222222-2222-4222-8222-222222222222',next='33333333-3333-4333-8333-333333333333';
const binding='fixture:qa-1';
test('fixed parameterized queries and fixture-only response projection',async()=>{
 const calls=[],time='2026-12-03T00:00:00.000Z';
 const answers=[[{revision:rev}],[{revision:rev,phase:'pending',created_at:time,updated_at:time,expires_at:'2026-12-03T00:01:00.000Z',extra:'ignore'}],[{revision:next}],[{removed:true}]];
 const store=createPostgresFixtureStore({fixtureSiteId:site,query:async(sql,params)=>{calls.push({sql,params});return {rows:answers.shift()};}});
 assert.equal(await store.start(binding),rev);
 assert.deepEqual(await store.get(binding),{revision:rev,phase:'pending',createdAt:time,updatedAt:time,expiresAt:'2026-12-03T00:01:00.000Z'});
 assert.equal(await store.transition(binding,rev,'exchange'),next);
 assert.equal(await store.remove(binding,next),true);
 for(const c of calls){assert.ok(c.sql.includes('identity_pilot_private.'));assert.equal(c.params[0],site);assert.match(c.params[1],/^[0-9a-f]{64}$/);assert.ok(!c.sql.includes(binding));assert.ok(!c.params.includes(binding));}
 assert.deepEqual(calls[2].params.slice(2),[rev,'exchange']);
});
test('non-fixture inputs, invalid revisions and malformed TTLs rejected before SQL',async()=>{
 let count=0;const store=createPostgresFixtureStore({fixtureSiteId:site,query:async()=>{count++;}});
 await assert.rejects(store.start('live-session'),/QA_FIXTURE_REQUIRED/);
 await assert.rejects(store.start(binding,301),/QA_TTL_INVALID/);
 await assert.rejects(store.transition(binding,'bad','exchange'),/QA_REVISION_INVALID/);
 await assert.rejects(store.transition(binding,rev,'other'),/QA_PHASE_INVALID/);
 await assert.rejects(store.remove({accessToken:'fixture'},rev),/QA_FIXTURE_REQUIRED/);
 assert.equal(count,0);
});
test('stale updates, missing records and stale deletions are not successes',async()=>{
 const results=[[],[{revision:null}],[{removed:false}]];
 const store=createPostgresFixtureStore({fixtureSiteId:site,query:async()=>({rows:results.shift()})});
 assert.equal(await store.get(binding),null);
 assert.equal(await store.transition(binding,rev,'exchange'),null);
 assert.equal(await store.remove(binding,rev),false);
});
test('database exceptions and malformed responses fail closed',async()=>{
 const broken=createPostgresFixtureStore({fixtureSiteId:site,query:async()=>{throw Error('private database error');}});
 await assert.rejects(broken.get(binding),e=>e.message==='QA_STORE_UNAVAILABLE');
 const malformed=createPostgresFixtureStore({fixtureSiteId:site,query:async()=>({rows:[{},{}]})});
 await assert.rejects(malformed.get(binding),/QA_STORE_RESPONSE_INVALID/);
});
