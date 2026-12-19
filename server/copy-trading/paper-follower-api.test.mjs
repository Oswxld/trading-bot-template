import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPaperFollowerHandler} from '../../api/copy-trading/paper-follower.mjs';
import {PAPER_FOLLOWER_SESSION_READ} from './paper-follower-session.mjs';
import {PAPER_CONTROL_INSERT} from './paper-session-control.mjs';
const env={OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_PAPER_CONTROLS:'true'};
const recordId='11111111-2222-4333-8444-555555555555',sessionId='22222222-2222-4333-8444-555555555555';
const body={action:'read',accountId:'DOT200',accountType:'demo',recordId};
const req=(data=body,origin='https://site.example')=>new Request('https://site.example/api/copy-trading/paper-follower',{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer fixture-token'},body:JSON.stringify(data)});
const fetcher=async()=>Response.json({data:[{account_id:'DOT200',account_type:'demo',currency:'USD'}]});
const row={record_id:recordId,account_id:'DOT200',currency:'USD',master_account_id:'DOT100',settings_revision:1,session_id:sessionId,session_settings_revision:1,initial_balance_minor:1000,simulated:true,execution_authorized:false,control_revision:null};
test('default off, foreign origin and real inputs denied',async()=>{
 const makeDatabase=()=>assert.fail('unexpected DB');
 assert.equal((await createPaperFollowerHandler({env:{...env,COPY_TRADING_PAPER_CONTROLS:''},makeDatabase})(req())).status,503);
 const handler=createPaperFollowerHandler({env,makeDatabase});
 assert.equal((await handler(req(body,'https://evil.example'))).status,403);
 assert.equal((await handler(req({...body,accountType:'real'}))).status,400);
});
test('read and start exact bound session, reject stale revisions',async()=>{
 const handler=createPaperFollowerHandler({env,fetcher,makeDatabase:()=>({query:async(sql,values)=>{
  if(sql===PAPER_FOLLOWER_SESSION_READ){assert.deepEqual(values,[recordId,'DOT200','USD']);return {rows:[row]};}
  assert.equal(sql,PAPER_CONTROL_INSERT);assert.deepEqual(values,[sessionId,1,'start',recordId,'DOT200']);
  return {rows:[{session_id:sessionId,revision:1,action:'start',state:'active',changed_at:'2026-12-17T00:00:00Z',simulated:true,execution_authorized:false}]};
 }})});
 assert.equal((await (await handler(req())).json()).session.state,'inactive');
 const command={...body,action:'start',sessionId,expectedRevision:0};
 assert.equal((await (await handler(req(command))).json()).session.state,'active');
 assert.equal((await handler(req({...command,expectedRevision:1}))).status,409);
});
test('unverified ownership blocks reads and commands',async()=>{
 const handler=createPaperFollowerHandler({env,fetcher:async()=>Response.json({data:[]}),makeDatabase:()=>({query:()=>assert.fail('unexpected SQL')})});
 assert.equal((await handler(req())).status,403);
});
