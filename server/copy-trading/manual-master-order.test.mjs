import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeManualMasterOrder,executeManualMasterOrder} from './manual-master-order.mjs';
const input={accountId:'DOT100',accountType:'demo',simulated:false,operationId:'11111111-2222-4333-8444-555555555555',payload:{buy:'1',price:0.5,parameters:{amount:0.5,basis:'stake',contract_type:'DIGITOVER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}}};
test('preserves operation ID and exact manual order terms',()=>{const r=normalizeManualMasterOrder(input);assert.equal(r.operationId,input.operationId);assert.equal(r.stakeMinor,50);assert.equal(r.expectedCurrency,'USD');assert.deepEqual(r.terms,{contractType:'DIGITOVER',market:'R_100',duration:1,barrier:'4'});assert.ok(Object.isFrozen(r.terms));});
test('rejects unsupported modes and ambiguous amounts',()=>{for(const a of [{...input,simulated:true},{...input,accountType:'real'},{...input,payload:{...input.payload,price:0.6}},{...input,payload:{...input.payload,parameters:{...input.payload.parameters,duration_unit:'m'}}}])assert.throws(()=>normalizeManualMasterOrder(a),/UNSUPPORTED/);});
test('private bridge remains disabled without explicit transport flag',async()=>{await assert.rejects(executeManualMasterOrder(input,{env:{COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'},query:()=>assert.fail('unexpected SQL'),fetcher:()=>assert.fail('unexpected network')}),{code:'MASTER_DEMO_TRANSPORT_DISABLED'});});

test('server normalization accepts exact barrier-free Rise/Fall in both account modes and rejects changed economics',()=>{
 for(const accountType of ['demo','real'])for(const contractType of ['CALL','PUT']){
  const {barrier,...parameters}=input.payload.parameters;
  const order={...input,accountType,payload:{...input.payload,parameters:{...parameters,contract_type:contractType,duration:5}}};
  const normalized=normalizeManualMasterOrder(order,accountType);
  assert.deepEqual(normalized.terms,{contractType,market:'R_100',duration:5});
  for(const patch of [{barrier:'123.45'},{selected_tick:5},{duration:11},{duration_unit:'m'},{basis:'payout'}])
   assert.throws(()=>normalizeManualMasterOrder({...order,payload:{...order.payload,parameters:{...order.payload.parameters,...patch}}},accountType),/UNSUPPORTED/);
 }
});
