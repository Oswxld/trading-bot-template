// Disposable PostgreSQL fixture only. Prove generated SCRAM verifier and
// restricted adapter work without contacting Supabase, Vercel or Deriv.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {prepareProvisioning,makeProvisioningSecrets,PROVISION_READ} from './provision-bulk-site.mjs';
import {createCredentialDatabase} from './credential-database.mjs';
import {BULK_SITE_READ} from './bulk-site-registry.mjs';
test('generated restricted login authenticates and sees only its disabled site',async()=>{
 const siteId='33333333-3333-4333-8333-333333333333',role='ct_'+siteId.replaceAll('-','');
 const admin=postgres('postgresql://postgres:fixture-only@localhost:5432/copy_trading_bulk_test',{ssl:false,max:1,debug:false});
 let restricted;
 try{
  const [row]=await admin.unsafe(PROVISION_READ,[siteId]);
  const adminUrl='postgresql://postgres:fixture@db.tspywzqhbrmuwimkvnae.supabase.co:5432/postgres';
  const plan=prepareProvisioning({row,siteId,patAppId:'fixture-pat-app',adminUrl,projectId:'prj_fixture',
   domain:{name:'site-c.example',projectId:'prj_fixture',verified:true},envKeys:['CLIENT_ID','OAUTH_REDIRECT_URI'],productionEnvKeys:['CLIENT_ID','OAUTH_REDIRECT_URI']});
  const {env,verifier}=makeProvisioningSecrets(plan,adminUrl);
  await admin.begin(async tx=>{
   await tx.unsafe("create role "+role+" login inherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls in role copy_trading_store password '"+verifier+"'");
   await tx.unsafe('update copy_trading_private.site_registry set pat_app_id=$2 where client_id=$1::uuid',[siteId,plan.patAppId]);
  });
  const u=new URL(env.COPY_TRADING_DATABASE_URL);u.hostname='localhost';u.pathname='/copy_trading_bulk_test';
  restricted=createCredentialDatabase({env:{...env,COPY_TRADING_DATABASE_URL:u.href},clientFactory:(url,opts)=>postgres(url,{...opts,ssl:false})});
  const own=await restricted.query(BULK_SITE_READ,[siteId]),other=await restricted.query(BULK_SITE_READ,['11111111-1111-4111-8111-111111111111']);
  assert.equal(own.rows.length,1);assert.equal(own.rows[0].enabled,false);
  assert.equal(own.rows[0].pat_app_id,plan.patAppId);assert.equal(other.rows.length,0);
 }finally{
  await restricted?.close();await admin.end();
 }
});
