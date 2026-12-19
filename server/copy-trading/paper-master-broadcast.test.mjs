import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changePaperMasterBroadcast,PAPER_BROADCAST_INSERT} from './paper-master-broadcast.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const args={accountId:'DOT100',accountType:'demo',accessToken:'fixture-token',action:'pause',expectedRevision:1,simulated:true};
const row={master_account_id:'DOT100',revision:2,action:'pause',state:'paused',changed_at:'2026-12-17T00:00:00Z',account_type:'demo',simulated:true,execution_authorized:false};
const fetcher=async(url,opts)=>{
 assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer fixture-token');
 return Response.json({data:[{account_id:'DOT100',account_type:'demo'}]});
};
test('fresh role check precedes exact master command; no token in database or receipt',async()=>{
 const calls=[];
 const result=await changePaperMasterBroadcast(args,{env,fetcher:async(...a)=>{calls.push('verify');return fetcher(...a);},query:async(sql,values)=>{
  calls.push('write');assert.equal(sql,PAPER_BROADCAST_INSERT);assert.deepEqual(values,['DOT100',2,'pause']);return {rows:[row]};
 }});
 assert.deepEqual(calls,['verify','write']);assert.equal(result.state,'paused');assert.equal(result.executionAuthorized,false);
 assert.equal(JSON.stringify(result).includes('fixture-token'),false);
});
test('rejects nonmaster, real, malformed and nonsimulated commands without I/O',async()=>{
 for(const changes of [{accountId:'DOT200'},{accountType:'real'},{simulated:false},{action:'trade'},{expectedRevision:-1}]){
  await assert.rejects(changePaperMasterBroadcast({...args,...changes},{env,fetcher:()=>assert.fail('unexpected read'),query:()=>assert.fail('unexpected write')}),{code:'PAPER_BROADCAST_INVALID'});
 }
});
test('broker session mismatch blocks write',async()=>{
 await assert.rejects(changePaperMasterBroadcast(args,{env,fetcher:async()=>Response.json({data:[{account_id:'DOT100',account_type:'real'}]}),query:()=>assert.fail('unexpected write')}),{code:'MASTER_TYPE_MISMATCH'});
});
test('uncertain receipt fails closed, without retries',async()=>{
 for(const rows of [[],[{...row,revision:3}],[{...row,state:'active'}],[{...row,execution_authorized:true}]]){
  let writes=0;
  await assert.rejects(changePaperMasterBroadcast(args,{env,fetcher,query:async()=>{writes++;return {rows};}}),{code:'PAPER_BROADCAST_OUTCOME_UNKNOWN'});
  assert.equal(writes,1);
 }
});
