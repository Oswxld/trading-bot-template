import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bulkSiteConfig,verifyBulkSite,BULK_SITE_READ} from './bulk-site-registry.mjs';
import {credentialDatabaseConfig} from './credential-database.mjs';
import {masterConfig} from './master-identity.mjs';
const id='11111111-1111-4111-8111-111111111111',role='ct_'+id.replaceAll('-','');
const env={COPY_TRADING_PROVIDER:'bulk',COPY_TRADING_SITE_ID:id,COPY_TRADING_DATABASE_ROLE:role,OAUTH_REDIRECT_URI:'https://www.site-a.example/',CLIENT_ID:'app-a',COPY_TRADING_PAT_APP_ID:'pat-a'};
const row={client_id:id,tenant_role:role,domain:'site-a.example',oauth_app_id:'app-a',pat_app_id:'pat-a',enabled:true};
test('site configuration binds UUID, role, callback and both app IDs; bulk does not activate old custom execution',async()=>{
 const c=bulkSiteConfig(env);assert.equal(c.tenantRole,role);
 assert.equal(masterConfig({...env,COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100'}),null);
 assert.deepEqual(await verifyBulkSite({env,query:async(sql,args)=>{assert.equal(sql,BULK_SITE_READ);assert.deepEqual(args,[id]);return {rows:[row]};}}),c);
 for(const bad of [{enabled:false},{tenant_role:'ct_other'},{client_id:'other'},{domain:'site-b.example'},{oauth_app_id:'app-b'},{pat_app_id:'pat-b'}])
  await assert.rejects(verifyBulkSite({env,query:async()=>({rows:[{...row,...bad}]})}),{code:'BULK_SITE_UNVERIFIED'});
 assert.equal(bulkSiteConfig({...env,COPY_TRADING_DATABASE_ROLE:'ct_other'}),null);
 assert.equal(bulkSiteConfig({...env,COPY_TRADING_PROVIDER:'custom'}),null);
});
test('Supabase pooler role suffix is explicit and TLS remains mandatory',()=>{
 const project='abcdefghijklmnopqrst',username=role+'.'+project;
 const config=credentialDatabaseConfig({...env,COPY_TRADING_DATABASE_PROJECT_REF:project,COPY_TRADING_DATABASE_URL:'postgresql://'+username+':fixture@aws-0-eu-central-1.pooler.supabase.com:6543/postgres'});
 assert.equal(config.role,role);assert.equal(config.options.ssl.rejectUnauthorized,true);
 assert.throws(()=>credentialDatabaseConfig({...env,COPY_TRADING_DATABASE_PROJECT_REF:project,COPY_TRADING_DATABASE_URL:'postgresql://'+username+':fixture@evil.example/postgres'}),{code:'CREDENTIAL_DATABASE_DISABLED'});
});
