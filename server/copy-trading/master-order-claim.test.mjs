import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMasterOrderClaim,MASTER_ORDER_CLAIM} from './master-order-claim.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const a={operationId:'11111111-2222-4333-8444-555555555555',accountId:'DOT100',accountType:'demo',fingerprint:'a'.repeat(64),stakeMinor:50,currency:'USD'};
test('exact receipt and duplicate fail closed',async()=>{
 let n=0;
 const claim=createMasterOrderClaim({env,query:async(sql,v)=>{assert.equal(sql,MASTER_ORDER_CLAIM);assert.deepEqual(v,[a.operationId,a.accountId,a.fingerprint,50,'USD']);return {rows:n++?[]:[{operation_id:v[0],account_id:v[1],fingerprint:v[2],stake_minor:v[3],currency:v[4],account_type:'demo'}]};}});
 assert.equal((await claim(a)).state,'claimed');assert.equal((await claim(a)).state,'not_claimed');
 await assert.rejects(claim({...a,accountType:'real'}),/INVALID/);assert.equal(n,2);
});
test('unknown write never retried',async()=>{let n=0;const claim=createMasterOrderClaim({env,query:async()=>{n++;throw Error('fixture');}});await assert.rejects(claim(a),/OUTCOME_UNKNOWN/);assert.equal(n,1);});
