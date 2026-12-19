import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateCopySettings,validateCopySettingsDraft,COPY_SETTINGS_BOUNDS} from '../../src/services/copy-trading-settings.mjs';
const fixed={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'2.00',maxConcurrent:'3',stopLoss:'10.00',takeProfit:'5.00'};
test('normalizes valid fixed, exact and multiplier settings using exact decimal strings',()=>{
 const result=validateCopySettings({...fixed,fixedStake:'0.5',maxStake:'2',maxConcurrent:3});
 assert.equal(result.ok,true);assert.deepEqual(result.settings,{...fixed,maxConcurrent:3});
 assert.equal(Object.isFrozen(result.settings),true);
 assert.equal(validateCopySettings({...fixed,mode:'exact',fixedStake:null}).ok,true);
 assert.equal(validateCopySettings({...fixed,mode:'multiplier',fixedStake:null,multiplier:'1.25'}).ok,true);
});
test('requires all risk limits; rejects floats, exponent notation, negative or out-of-range amounts',()=>{
 for(const field of ['maxStake','stopLoss','takeProfit','fixedStake']){
  for(const value of ['',null,0,'0','-1','NaN','Infinity','1e2','1.001',' 1','01','1000000.01',1.25]){
   const r=validateCopySettings({...fixed,[field]:value});assert.equal(r.ok,false,field+':'+String(value));assert.ok(r.errors[field]);
  }
 }
 for(const value of [0,101,'1.5',1.5,'1e1','01',null,true,Infinity]){
  assert.equal(validateCopySettings({...fixed,maxConcurrent:value}).errors.maxConcurrent,'INVALID_CONCURRENCY_LIMIT');
 }
 assert.equal(COPY_SETTINGS_BOUNDS.maxConcurrent,100);
});
test('requires fixed stake at or below cap and stake cap at or below loss budget',()=>{
 assert.equal(validateCopySettings({...fixed,fixedStake:'2.01'}).errors.fixedStake,'FIXED_STAKE_EXCEEDS_LIMIT');
 assert.equal(validateCopySettings({...fixed,stopLoss:'1.99'}).errors.maxStake,'STAKE_EXCEEDS_STOP_LOSS');
 assert.equal(validateCopySettings({...fixed,fixedStake:'2',maxStake:'2',stopLoss:'2'}).ok,true);
});
test('strict server contract rejects unknown fields and inactive stakes',()=>{
 for(const input of [null,[],{...fixed,executionEnabled:true},{...fixed,accountId:'DOT1'},{...fixed,stopLoss:undefined}]){
  assert.equal(validateCopySettings(input).ok,false);
 }
 assert.equal(validateCopySettings({...fixed,mode:'exact'}).errors.fixedStake,'INACTIVE_FIELD_MUST_BE_NULL');
 assert.equal(validateCopySettings({...fixed,multiplier:'2'}).errors.multiplier,'INACTIVE_FIELD_MUST_BE_NULL');
 assert.equal(validateCopySettings({...fixed,mode:'unknown'}).errors.mode,'INVALID_SIZING_MODE');
 assert.equal(validateCopySettings({...fixed,mode:'multiplier',fixedStake:null,multiplier:'100.01'}).ok,false);
});
test('draft adapter explicitly omits inactive values and never authorizes execution',()=>{
 const draft={...fixed,mode:'exact',fixedStake:'0.5',multiplier:'3'};
 const r=validateCopySettingsDraft(draft);
 assert.equal(r.ok,true);assert.equal(r.settings.fixedStake,null);assert.equal(r.settings.multiplier,null);
 assert.equal('executionEnabled' in r.settings,false);
 assert.deepEqual(validateCopySettings(r.settings).settings,r.settings);
});
