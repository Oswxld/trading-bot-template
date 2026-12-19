import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPaperBroadcastHandler} from '../../api/copy-trading/paper-broadcast.mjs';
import {PAPER_BROADCAST_READ,PAPER_BROADCAST_INSERT} from './paper-master-broadcast.mjs';
const env={OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_PAPER_CONTROLS:'true'};
const body={accountId:'DOT100',accountType:'demo',action:'read'};
const req=(data=body,origin='https://site.example')=>new Request('https://site.example/api/copy-trading/paper-broadcast',{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer fixture-token','sec-fetch-site':'same-origin'},body:JSON.stringify(data)});
const fetcher=async()=>Response.json({data:[{account_id:'DOT100',account_type:'demo'}]});
test('default off and cross-origin or wrong account fail before database',async()=>{
 const makeDatabase=()=>assert.fail('unexpected database');
 assert.equal((await createPaperBroadcastHandler({env:{...env,COPY_TRADING_PAPER_CONTROLS:''},makeDatabase})(req())).status,503);
 const run=createPaperBroadcastHandler({env,makeDatabase});
 assert.equal((await run(req(body,'https://evil.example'))).status,403);
 assert.equal((await run(req({...body,accountId:'DOT200'}))).status,403);
 assert.equal((await run(req({...body,accountType:'real'}))).status,400);
});
test('reads default inactive and sends exact revision-bound control',async()=>{
 const run=createPaperBroadcastHandler({env,fetcher,makeDatabase:()=>({query:async(sql,values)=>{
  if(sql===PAPER_BROADCAST_READ){assert.deepEqual(values,['DOT100']);return {rows:[]};}
  assert.equal(sql,PAPER_BROADCAST_INSERT);assert.deepEqual(values,['DOT100',1,'start']);
  return {rows:[{master_account_id:'DOT100',revision:1,action:'start',state:'active',changed_at:'2026-12-17T00:00:00Z',account_type:'demo',simulated:true,execution_authorized:false}]};
 }})});
 const read=await (await run(req())).json();assert.equal(read.broadcast.state,'inactive');assert.equal(read.executionEnabled,false);
 const started=await (await run(req({...body,action:'start',expectedRevision:0}))).json();assert.equal(started.broadcast.state,'active');assert.equal(started.executionEnabled,false);
});
test('failed ownership never executes SQL; uncertain write never retries',async()=>{
 const denied=createPaperBroadcastHandler({env,fetcher:async()=>Response.json({data:[]}),makeDatabase:()=>({query:()=>assert.fail('unexpected query')})});
 assert.equal((await denied(req())).status,403);
 let writes=0;
 const run=createPaperBroadcastHandler({env,fetcher,makeDatabase:()=>({query:async()=>{writes++;throw Error('secret fixture');}})});
 const response=await run(req({...body,action:'start',expectedRevision:0}));
 assert.equal(response.status,503);assert.equal((await response.json()).code,'PAPER_BROADCAST_OUTCOME_UNKNOWN');assert.equal(writes,1);
});
