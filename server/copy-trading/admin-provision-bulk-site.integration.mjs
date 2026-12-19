// Disposable CI database only: prove the admin RPC's generated SCRAM
// verifier authenticates through the same restricted server adapter.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {makeProvisioningSecrets} from './provision-bulk-site.mjs';
import {createCredentialDatabase} from './credential-database.mjs';
import {BULK_SITE_READ} from './bulk-site-registry.mjs';
test('MFA-authorized preparation returns a disabled isolated login',async()=>{
 const siteId='77777777-7777-4777-8777-777777777777',role='ct_'+siteId.replaceAll('-','');
 const admin=postgres('postgresql://postgres:fixture-only@localhost:5432/copy_trading_bulk_test',{ssl:false,max:1,debug:false});
 let restricted;
 try{
  await admin.unsafe('insert into public.third_party_clients values($1::uuid,$2,$3,false)',[siteId,'site-g.example','oauth-g']);
  await admin.unsafe("update auth.sessions set revoked=false where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'");
  const {env,verifier}=makeProvisioningSecrets({siteId,role,patAppId:'pat-g',pooler:false},
   'postgresql://postgres:fixture@db.tspywzqhbrmuwimkvnae.supabase.co:5432/postgres');
  const rows=await admin.begin(async tx=>{
   await tx.unsafe('set local role authenticated');
   await tx.unsafe("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',session_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',role:'authenticated',aal:'aal2'})]);
   return tx.unsafe('select public.third_party_prepare_copy_site_setup($1::uuid,$2,$3,$4,$5,$6,$7) as result',
    [siteId,'site-g.example','oauth-g','dedicated','pat-g',verifier,'fixture']);
  });
  assert.equal(rows[0].result.tenantRole,role);assert.equal(rows[0].result.enabled,false);
  const u=new URL(env.COPY_TRADING_DATABASE_URL);u.hostname='localhost';u.pathname='/copy_trading_bulk_test';
  restricted=createCredentialDatabase({env:{...env,COPY_TRADING_DATABASE_URL:u.href},clientFactory:(url,opts)=>postgres(url,{...opts,ssl:false})});
  const own=await restricted.query(BULK_SITE_READ,[siteId]),
   other=await restricted.query(BULK_SITE_READ,['55555555-5555-4555-8555-555555555555']);
  assert.equal(own.rows.length,1);assert.equal(own.rows[0].enabled,false);assert.equal(other.rows.length,0);
 }finally{await restricted?.close();await admin.end();}
});
