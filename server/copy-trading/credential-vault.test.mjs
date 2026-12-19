import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {credentialVaultReady,sealFollowerCredential,openFollowerCredential} from './credential-vault.mjs';
import {COPY_CONSENT_VERSION} from './follower-authorization.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR123',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT456',COPY_TRADING_PAT_APP_ID:'pat-fixture',CLIENT_ID:'oauth-fixture',OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_CREDENTIAL_KEY:randomBytes(32).toString('base64')};
const binding={recordId:'11111111-2222-4333-8444-555555555555',accountId:'DOT789',accountType:'demo',currency:'USD',revision:1,consentVersion:COPY_CONSENT_VERSION};
const token='fixture-follower-secret';
const seal=(b=binding,e=env)=>sealFollowerCredential(token,b,{env:e});
const open=(envelope,b=binding,e=env)=>openFollowerCredential(envelope,b,{env:e});
test('encrypts and authenticates credentials with independent random IVs',()=>{
 assert.equal(credentialVaultReady(env),true);
 const a=seal(),b=seal();
 assert.deepEqual(Object.keys(a),['version','keyId','iv','ciphertext','tag']);
 assert.notEqual(a.iv,b.iv);assert.notEqual(a.ciphertext,b.ciphertext);
 assert.equal(JSON.stringify(a).includes(token),false);
 assert.equal(JSON.stringify(a).includes(env.COPY_TRADING_CREDENTIAL_KEY),false);
 assert.equal(open(a),token);assert.equal(open(b),token);
 assert.equal(Object.isFrozen(a),true);
});
test('missing or invalid key and incomplete configuration disable vault',()=>{
 for(const e of [{...env,COPY_TRADING_CREDENTIAL_KEY:''},{...env,COPY_TRADING_CREDENTIAL_KEY:Buffer.alloc(31).toString('base64')},{...env,COPY_TRADING_CREDENTIAL_KEY:env.COPY_TRADING_CREDENTIAL_KEY+'\n'},{...env,OAUTH_REDIRECT_URI:'http://site.example/'},{...env,COPY_TRADING_PAT_APP_ID:''},{...env,CLIENT_ID:''}]){
  assert.equal(credentialVaultReady(e),false);
  assert.throws(()=>seal(binding,e),{code:'CREDENTIAL_VAULT_DISABLED'});
 }
});
test('cannot swap ciphertext between sites, accounts, modes, masters, apps or revisions',()=>{
 const encrypted=seal();
 for(const b of [{...binding,accountId:'DOT999'},{...binding,accountType:'real'},{...binding,currency:'EUR'},{...binding,recordId:'22222222-2222-4333-8444-555555555555'},{...binding,revision:2}]){
  assert.throws(()=>open(encrypted,b),{code:'CREDENTIAL_ENVELOPE_INVALID'});
 }
 for(const e of [{...env,OAUTH_REDIRECT_URI:'https://another.example/'},{...env,COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT555'},{...env,COPY_TRADING_PAT_APP_ID:'another-app'},{...env,CLIENT_ID:'another-oauth'},{...env,COPY_TRADING_CREDENTIAL_KEY:randomBytes(32).toString('base64')}]){
  assert.throws(()=>open(encrypted,binding,e),{code:'CREDENTIAL_ENVELOPE_INVALID'});
 }
});
test('rejects malformed or tampered envelopes without leaking secrets',()=>{
 const a=seal();
 const flip=s=>(s[0]==='A'?'B':'A')+s.slice(1);
 for(const modified of [null,{...a,version:2},{...a,keyId:'unknown'},{...a,tag:flip(a.tag)},{...a,iv:flip(a.iv)},{...a,ciphertext:flip(a.ciphertext)},{...a,ciphertext:'a'.repeat(12000)},{...a,extra:token}]){
  assert.throws(()=>open(modified),{message:'CREDENTIAL_ENVELOPE_INVALID'});
 }
});
test('fails closed for synthetic accounts, master account, invalid consent or invalid token',()=>{
 for(const b of [{...binding,accountId:'DOT789_ADMIN_TEST'},{...binding,accountId:'DOT456'},{...binding,consentVersion:'old'},{...binding,revision:0},{...binding,recordId:'not-a-uuid'}]){
  assert.throws(()=>seal(b),{code:'CREDENTIAL_BINDING_INVALID'});
 }
 for(const pat of ['', 'invalid token', 'a'.repeat(8193)])assert.throws(()=>sealFollowerCredential(pat,binding,{env}),{code:'FOLLOWER_CREDENTIAL_REJECTED'});
});
