import {test} from 'node:test';
import assert from 'node:assert/strict';
import {credentialDatabaseConfig,createCredentialDatabase} from './credential-database.mjs';
import {PENDING_ENROLLMENT_INSERT} from './credential-store.mjs';
import {SUPABASE_ROOT_CA} from './supabase-root-ca.mjs';
import {X509Certificate} from 'node:crypto';
const env={COPY_TRADING_DATABASE_ROLE:'ct_site_a',COPY_TRADING_DATABASE_URL:'postgresql://ct_site_a:fixture@database.example:5432/copy_trading'};
const safe={login_role:'ct_site_a',effective_role:'ct_site_a',restricted:true,store_member:true,isolated:true,rls_active:true,can_insert:true,no_mutations:true,revoke_columns_only:true};
const values=Array(8).fill('fixture');
test('requires exact restricted login and verified TLS, disallows URL option overrides',()=>{
 const config=credentialDatabaseConfig(env);
 assert.equal(config.options.ssl.rejectUnauthorized,true);
 assert.equal(config.options.ssl.servername,'database.example');
 for(const url of ['', 'postgresql://postgres:fixture@database.example/copy_trading','postgresql://ct_site_a:fixture@database.example/copy_trading?sslmode=disable','postgresql://ct_site_a@database.example/copy_trading','http://ct_site_a:fixture@database.example/copy_trading']){
  assert.throws(()=>credentialDatabaseConfig({...env,COPY_TRADING_DATABASE_URL:url}),{code:'CREDENTIAL_DATABASE_DISABLED'});
 }
});
test('trusts the official Supabase CA on correctly bound Supabase hosts without disabling TLS checks',()=>{
 const project='tspywzqhbrmuwimkvnae';
 const pooler=credentialDatabaseConfig({...env,COPY_TRADING_DATABASE_PROJECT_REF:project,COPY_TRADING_DATABASE_URL:'postgresql://ct_site_a.'+project+':fixture@aws-0-eu-central-1.pooler.supabase.com:5432/postgres'});
 const direct=credentialDatabaseConfig({...env,COPY_TRADING_DATABASE_PROJECT_REF:project,COPY_TRADING_DATABASE_URL:'postgresql://ct_site_a:fixture@db.'+project+'.supabase.co:5432/postgres'});
 for(const config of [pooler,direct]){
  assert.equal(config.options.ssl.rejectUnauthorized,true);
  assert(config.options.ssl.ca.includes(SUPABASE_ROOT_CA));
 }
 assert.match(new X509Certificate(SUPABASE_ROOT_CA).subject,/Supabase Root 2021 CA/);
 assert.equal(credentialDatabaseConfig(env).options.ssl.ca,undefined);
});
function fixture(row=safe){
 const calls=[];
 const clientFactory=(url,options)=>({begin:async fn=>fn({unsafe:async(sql,args)=>{
  calls.push([sql,args]);return sql===PENDING_ENROLLMENT_INSERT?[{record_id:'test'}]:[row];
 }}),end:async()=>{calls.push('closed');}});
 return {calls,db:createCredentialDatabase({env,clientFactory})};
}
test('checks role and RLS in transaction before parameterized insert and closes',async()=>{
 const {calls,db}=fixture();
 assert.deepEqual(await db.query(PENDING_ENROLLMENT_INSERT,values),{rows:[{record_id:'test'}]});
 assert.match(calls[0][0],/row_security_active/);
 assert.deepEqual(calls[1],[PENDING_ENROLLMENT_INSERT,values]);assert.equal(calls[2],'closed');
});
test('classifies database failures without exposing private driver details',async()=>{
 for(const [code,diagnostic] of [['28P01','COPY_DATABASE_AUTH_FAILED'],['SELF_SIGNED_CERT_IN_CHAIN','COPY_DATABASE_TLS_FAILED'],['CONNECT_TIMEOUT','COPY_DATABASE_CONNECTION_FAILED'],['42501','COPY_DATABASE_SCHEMA_FAILED'],['other','COPY_DATABASE_UNAVAILABLE']]){
  const secret='fixture-private-driver-message';
  const db=createCredentialDatabase({env,clientFactory:()=>({begin:async()=>{throw Object.assign(Error(secret),{code});},end:async()=>{}})});
  await assert.rejects(db.query(PENDING_ENROLLMENT_INSERT,values),e=>e.code==='CREDENTIAL_DATABASE_UNAVAILABLE'&&e.diagnostic===diagnostic&&!e.message.includes(secret));
 }
});
test('rejects privileged or mismatched roles, missing RLS, arbitrary statements',async()=>{
 for(const row of [{...safe,restricted:false},{...safe,rls_active:false},{...safe,login_role:'postgres'},{...safe,isolated:false},{...safe,no_mutations:false},{...safe,revoke_columns_only:false}]){
  const {calls,db}=fixture(row);
  await assert.rejects(db.query(PENDING_ENROLLMENT_INSERT,values),{code:'CREDENTIAL_DATABASE_ROLE_UNSAFE'});
  assert.equal(calls.length,2);assert.equal(calls[1],'closed');
 }
 const {calls,db}=fixture();
 await assert.rejects(db.query('select * from secrets',[]),{code:'CREDENTIAL_DATABASE_QUERY_DENIED'});assert.equal(calls.length,0);
});

test('Demo dispatch SQL requires scoped inputs and checks only Demo execution tables',async()=>{
 const {DEMO_COPY_OPEN}=await import('./demo-copy-orders.mjs');
 const {calls,db}=fixture({...safe,can_read:true,columns_safe:true});
 await assert.rejects(db.query(DEMO_COPY_OPEN,Array(4).fill('fixture')),{code:'CREDENTIAL_DATABASE_QUERY_DENIED'});
 assert.equal(calls.length,0);
 await db.query(DEMO_COPY_OPEN,Array(5).fill('fixture'));
 const checks=calls.slice(0,-2).map(x=>x[0]).join(' ');
 assert.match(checks,/demo_copy_controls/);assert.match(checks,/demo_copy_orders/);assert.match(checks,/demo_copy_receipts/);assert.match(checks,/demo_copy_settlements/);
 assert.doesNotMatch(checks,/real_copy_/);
});
test('scoped master request reuses a restricted connection pool and ends it once',async()=>{
 let opened=0,ended=0,transactions=0;
 const clientFactory=(url,opts)=>{opened++;assert.equal(opts.max,12);return {begin:async fn=>{transactions++;return fn({unsafe:async(sql)=>sql===PENDING_ENROLLMENT_INSERT?[{record_id:'test'}]:[safe]});},end:async()=>{ended++;}};};
 const db=createCredentialDatabase({env,clientFactory,reuseClient:true});
 await Promise.all([db.query(PENDING_ENROLLMENT_INSERT,values),db.query(PENDING_ENROLLMENT_INSERT,values)]);
 assert.equal(opened,1);assert.equal(transactions,2);assert.equal(ended,0);
 await db.close();await db.close();assert.equal(ended,1);
 await assert.rejects(db.query(PENDING_ENROLLMENT_INSERT,values));
});

test('bulk site and master reads verify their own RLS; bulk demo claim never checks paper tables',async()=>{
 const {BULK_SITE_READ}=await import('./bulk-site-registry.mjs');
 const {BULK_MASTER_READ}=await import('./bulk-master-context.mjs');
 const {MASTER_ORDER_CLAIM}=await import('./master-order-claim.mjs');
 const calls=[];
 const clientFactory=()=>({begin:async fn=>fn({unsafe:async(sql,args)=>{
  calls.push([sql,args]);return [{...safe,can_read:true,columns_safe:true}];
 }}),end:async()=>{}});
 const db=createCredentialDatabase({env:{...env,COPY_TRADING_PROVIDER:'bulk'},clientFactory});
 await db.query(BULK_SITE_READ,['fixture']);
 await db.query(BULK_MASTER_READ,['MASTER','demo']);
 await db.query(MASTER_ORDER_CLAIM,Array(5).fill('fixture'));
 const statements=calls.map(x=>x[0]).join('\n');
 assert.match(statements,/row_security_active\('copy_trading_private.site_registry/);
 assert.match(statements,/row_security_active\('copy_trading_private.master_profiles/);
 assert.match(statements,/row_security_active\('copy_trading_private.master_order_claims/);
 assert.doesNotMatch(statements,/paper_/);
});

