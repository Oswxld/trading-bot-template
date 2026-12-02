import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,chmodSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEncryptedPilotStore} from './session-store.mjs';
const key='ab'.repeat(32),binding='A'.repeat(43),other='B'.repeat(43);
test('encrypted persistent records survive reopen and enforce conditional revision and expiration',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pilot-store-'));chmodSync(dir,0o700);
 const path=join(dir,'state.db');let now=1800000000000;
 let store=createEncryptedPilotStore({path,key,clock:()=>now});
 try{
  const value={phase:'pending',expiresAt:now+300000,verifier:'fixture-verifier-not-plaintext'};
  const rev=store.start(binding,value);
  assert.ok(!readFileSync(path).includes(Buffer.from(value.verifier)));
  assert.equal(store.get(other),null);store.close();
  store=createEncryptedPilotStore({path,key,clock:()=>now});
  assert.deepEqual(store.get(binding),{revision:rev,value});
  const next=store.replace(binding,rev,{...value,phase:'exchange'});assert.ok(next);
  assert.equal(store.replace(binding,rev,value),null);
  store.remove(binding,rev);assert.equal(store.get(binding).revision,next);
  now+=300001;assert.equal(store.get(binding),null);
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('wrong key cannot decrypt or identify another operator record; logout removes current record',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pilot-store-'));chmodSync(dir,0o700);
 const path=join(dir,'state.db'),now=1800000000000;
 const first=createEncryptedPilotStore({path,key,clock:()=>now});
 const second=createEncryptedPilotStore({path,key:'cd'.repeat(32),clock:()=>now});
 try{
  first.start(binding,{phase:'session',expiresAt:now+900000,accessToken:'fictional-fixture'});
  assert.equal(second.get(binding),null);first.remove(binding);assert.equal(first.get(binding),null);
 }finally{first.close();second.close();rmSync(dir,{recursive:true,force:true});}
});
