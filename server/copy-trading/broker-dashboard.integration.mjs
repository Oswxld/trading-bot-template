// Disposable CI database only. All broker activity is synthetic.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {createCredentialDatabase} from './credential-database.mjs';
import {readBrokerCopyDashboard} from './broker-copy-dashboard.mjs';
import {writeMasterBroadcast} from './broker-master-broadcast.mjs';
import {updateBalanceShare} from './follower-balance-sharing.mjs';
test('restricted PostgreSQL: broker dashboards isolate master and follower modes and verified history',async()=>{
 const env={COPY_TRADING_DATABASE_ROLE:'ct_fixture_a',COPY_TRADING_DATABASE_URL:'postgresql://ct_fixture_a:fixture-only@localhost:5432/copy_trading_test',
  COPY_TRADING_MASTER_REAL_ACCOUNT:'CR9300',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT9300',COPY_TRADING_MASTER_BROADCAST_CONTROLS:'true',
  COPY_TRADING_DEMO_CONTROLS:'true',COPY_TRADING_DEMO_ORDER_DISPATCH:'true',COPY_TRADING_MASTER_DEMO_TRANSPORT:'true',COPY_TRADING_MANUAL_MASTER_ENDPOINT:'true',
  COPY_TRADING_REAL_CONTROLS:'true',COPY_TRADING_REAL_ORDER_DISPATCH:'true',COPY_TRADING_REAL_MASTER_TRANSPORT:'true',COPY_TRADING_REAL_MASTER_ENDPOINT:'true'};
 const sql=postgres(env.COPY_TRADING_DATABASE_URL,{ssl:false,max:1});
 const db=createCredentialDatabase({env,clientFactory:(url,options)=>postgres(url,{...options,ssl:false}),reuseClient:true});
 try{
  for(const [mode,master,account,rec,order] of [
   ['demo','DOT9300','DOT9301','94999999-2222-4333-8444-555555555555','95999999-2222-4333-8444-555555555555'],
   ['real','CR9300','CR9301','96999999-2222-4333-8444-555555555555','97999999-2222-4333-8444-555555555555']]){
   const prefix='copy_trading_private.'+mode+'_copy_';
   await sql.unsafe(`insert into copy_trading_private.follower_credentials(record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope) values($1,$2,$3,'USD',$4,'copy-trading-consent-v1',$5::text::jsonb)`,[rec,account,mode,master,JSON.stringify({version:1,keyId:'a'.repeat(32),iv:'a'.repeat(16),ciphertext:'aaaa',tag:'a'.repeat(22)})]);
   await sql.unsafe(`insert into copy_trading_private.follower_settings(record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor) values($1,'fixed',50,100,1,200,200)`,[rec]);
   await sql.unsafe(`insert into ${prefix}controls(record_id,revision,action,settings_revision,consent_version) values($1,1,'start',1,$2)`,[rec,mode+'-copy-consent-v1']);
   await sql.unsafe(`insert into ${prefix}orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier) values($1,$2,1,1,'1001','2001',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4')`,[order,rec]);
   await sql.unsafe(`insert into ${prefix}receipts(order_id,contract_id,transaction_id,purchase_at) values($1,'3001','4001',clock_timestamp())`,[order]);
   await sql.unsafe(`insert into ${prefix}settlements(order_id,sell_transaction_id,sell_price_minor,profit_minor) values($1,'5001',75,25)`,[order]);
   await writeMasterBroadcast({env,query:db.query,mode,action:'start',expectedRevision:0});
   await updateBalanceShare({env,query:db.query,mode,accountId:account,allowed:true,expectedRevision:0});
   const args={env,query:db.query,mode},view=await readBrokerCopyDashboard({...args,accountId:master,role:'master'});
   assert.equal(view.summary.followers,1);assert.equal(view.summary.activeFollowers,1);assert.equal(view.summary.copied,1);assert.equal(view.summary.profitMinor,25);
   assert.equal(view.followers[0].accountId,account);assert.equal(view.followers[0].balanceShared,true);assert.equal(view.activity[0].state,'settled');assert.equal(view.broadcast.state,'active');
   assert.equal(JSON.stringify(view).includes('credential_envelope'),false);
   const own=await readBrokerCopyDashboard({...args,accountId:account,role:'follower'});
   assert.equal(own.summary.copied,1);assert.equal(own.activity[0].accountId,account);
   const other=await readBrokerCopyDashboard({...args,accountId:mode==='demo'?'DOT9302':'CR9302',role:'follower'});
   assert.equal(other.summary.copied,0);assert.equal(other.followers.length,0);assert.equal(other.activity.length,0);
   await writeMasterBroadcast({env,query:db.query,mode,action:'pause',expectedRevision:1});
   assert.equal((await readBrokerCopyDashboard({...args,accountId:master,role:'master'})).broadcast.state,'paused');
  }
 }finally{await db.close();await sql.end({timeout:1});}
});
