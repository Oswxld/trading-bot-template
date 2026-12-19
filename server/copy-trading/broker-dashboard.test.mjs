import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBrokerDashboardHandler} from '../../server/copy-trading-http/dashboard.mjs';
import {DEMO_DASHBOARD_SUMMARY,DEMO_DASHBOARD_FOLLOWERS,DEMO_DASHBOARD_TRADES} from './broker-copy-dashboard.mjs';
import {BALANCE_SHARE_READ,BALANCE_SHARE_CREDENTIAL} from './follower-balance-sharing.mjs';
import {masterBroadcastGate,MASTER_BROKER_BROADCAST_READ} from './broker-master-broadcast.mjs';
const env={OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_DASHBOARD_ENABLED:'true',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',
 COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_DEMO_ORDER_DISPATCH:'true'};
const summary={followers:'1',active_followers:'1',copied:'2',open:'1',unresolved:'1',settled:'1',won:'1',lost:'0',stake_minor:'100',profit_minor:'25',gross_profit_minor:'25',gross_loss_minor:'0',max_drawdown_minor:'0'};
const member={account_id:'DOT200',currency:'USD',state:'pending',permission_state:'active',active:true,balance_shared:false,share_revision:0,matching:'1',copied:'2',profit_minor:'25',sizing_mode:'fixed',fixed_stake_minor:50,max_stake_minor:100};
function req(body,origin='https://site.example'){
 return new Request('https://site.example/api/copy-trading/dashboard',{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json',Authorization:'Bearer fixture-token'},body:JSON.stringify(body)});
}
const base={action:'dashboard',accountId:'DOT200',accountType:'demo',search:'',offset:0,tradeOffset:0};
function fixture({accountId='DOT200',mode='demo',queryOverride,socketFactory}={}){
 const calls=[],fetcher=async(url)=>{if(url.endsWith('/accounts'))return Response.json({data:[{account_id:accountId,account_type:mode,currency:'USD'}]});throw Error('unexpected broker lookup');};
 const query=async(sql,args)=>{calls.push([sql,args]);if(queryOverride)return queryOverride(sql,args);
  if(sql===DEMO_DASHBOARD_SUMMARY)return {rows:[summary]};
  if(sql===DEMO_DASHBOARD_FOLLOWERS)return {rows:[member]};
  if(sql===DEMO_DASHBOARD_TRADES)return {rows:[]};throw Error('unexpected SQL');};
 return {calls,handler:createBrokerDashboardHandler({env,fetcher,makeDatabase:()=>({query}),socketFactory})};
}
test('follower ledger scope is derived from fresh broker identity; master sees only selected mode',async()=>{
 const f=fixture();let response=await f.handler(req(base));assert.equal(response.status,200);
 const d=(await response.json()).dashboard;assert.equal(d.summary.profitMinor,25);assert.equal(d.followers[0].balanceShared,false);
 assert.ok(f.calls.every(([,args])=>args[0]==='DOT100'&&args[1]==='DOT200'));
 const m=fixture({accountId:'DOT100'});response=await m.handler(req({...base,accountId:'DOT100'}));assert.equal(response.status,200);
 assert.ok(m.calls.every(([,args])=>args[0]==='DOT100'&&args[1]===null));
});
test('cross-origin, forged mode and follower attempting master commands or another balance are rejected before database access',async()=>{
 const f=fixture();
 for(const request of [req(base,'https://evil.example'),req({...base,accountType:'real'}),req({action:'broadcast',accountId:'DOT200',accountType:'demo',command:'start',expectedRevision:0}),
  req({action:'balance',accountId:'DOT200',accountType:'demo',target:'DOT201'})]){
  const result=await f.handler(request);assert.equal(result.status,403);
 }
 assert.equal(f.calls.length,0);
});
test('master cannot retrieve a private balance or cause credential access without independent follower consent',async()=>{
 const f=fixture({accountId:'DOT100',queryOverride:async(sql)=>{
  assert.equal(sql,BALANCE_SHARE_READ);return {rows:[{account_id:'DOT200',account_type:'demo',revision:0,allowed:false}]};
 }});
 const response=await f.handler(req({action:'balance',accountId:'DOT100',accountType:'demo',target:'DOT200'}));
 assert.equal(response.status,503);assert.equal(f.calls.length,1);assert.ok(!f.calls.some(x=>x[0]===BALANCE_SHARE_CREDENTIAL));
});
test('master gate fails closed when paused or activation revision changes mid-event',async()=>{
 const now=Date.now(),managed={...env,COPY_TRADING_MASTER_BROADCAST_CONTROLS:'true'};
 let revision=1,state='active',action='start';
 const query=async(sql,args)=>{assert.equal(sql,MASTER_BROKER_BROADCAST_READ);assert.deepEqual(args,['DOT100','demo']);return {rows:[{master_account_id:'DOT100',account_type:'demo',revision,state,action,changed_at:new Date(now-1000)}]};};
 const gate=await masterBroadcastGate({env:managed,query,mode:'demo',receipt:{observedAt:now,sentAt:now}});
 assert.equal(await gate(),true);
 revision++;state='paused';action='pause';assert.equal(await gate(),false);
 revision++;state='active';action='resume';assert.equal(await gate(),false);
});
