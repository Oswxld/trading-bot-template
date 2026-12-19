import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareProvisioning,makeProvisioningSecrets} from './provision-bulk-site.mjs';
import {credentialDatabaseConfig} from './credential-database.mjs';

const siteId='11111111-1111-4111-8111-111111111111',role='ct_'+siteId.replaceAll('-','');
const projectId='prj_fixture',patAppId='reported-a';
const adminUrl='postgresql://postgres:fixture@db.tspywzqhbrmuwimkvnae.supabase.co:5432/postgres';
const fixture={siteId,projectId,patAppId,adminUrl,row:{client_id:siteId,tenant_role:role,domain:'site-a.example',
 oauth_app_id:'app-a',pat_app_id:null,reporting_app_id_candidate:patAppId,source_active:true,enabled:false,role_exists:false},
 domain:{name:'site-a.example',projectId,verified:true},envKeys:['CLIENT_ID','OAUTH_REDIRECT_URI'],productionEnvKeys:['CLIENT_ID','OAUTH_REDIRECT_URI']};
test('preflight reuses reporting app ID as a candidate, with no enablement',()=>{
 const plan=prepareProvisioning(fixture);
 assert.equal(plan.fromReporting,true);assert.equal(plan.role,role);
 assert.equal(prepareProvisioning({...fixture,patAppId:'alternate'}).fromReporting,false);
 assert.doesNotMatch(JSON.stringify(plan),/postgresql|fixture@/);
});
test('refuses unbound, inactive, enabled and already provisioned sites',()=>{
 for(const change of [{client_id:'22222222-2222-4222-8222-222222222222'},{tenant_role:'ct_other'},{source_active:false},{enabled:true},{role_exists:true},{pat_app_id:'old'},{oauth_app_id:null}])
  assert.throws(()=>prepareProvisioning({...fixture,row:{...fixture.row,...change}}),/SITE_NOT_READY/);
});
test('refuses wrong or unverified project and configuration conflicts',()=>{
 for(const change of [{name:'other.example'},{projectId:'prj_other'},{verified:false},{gitBranch:'preview'},{redirect:'other.example'}])
  assert.throws(()=>prepareProvisioning({...fixture,domain:{...fixture.domain,...change}}),/VERCEL_DOMAIN_MISMATCH/);
 for(const envKeys of [[],['CLIENT_ID'],[...fixture.envKeys,'COPY_TRADING_DATABASE_URL']])
  assert.throws(()=>prepareProvisioning({...fixture,envKeys}),/VERCEL_ENV_CONFLICT/);
});
test('restricts admin connection to the expected Dwellio project and session port',()=>{
 for(const url of [adminUrl.replace('tspywzqhbrmuwimkvnae','other-project'),adminUrl.replace(':5432',':6543'),adminUrl+'?sslmode=disable',adminUrl.replace('postgres:fixture','shared:fixture')])
  assert.throws(()=>prepareProvisioning({...fixture,adminUrl:url}),/ADMIN_DATABASE_INVALID/);
});
test('per-tenant secrets are independent, production only and all controls remain false',()=>{
 for(const url of [adminUrl,'postgresql://postgres.tspywzqhbrmuwimkvnae:fixture@aws-0-eu-west-1.pooler.supabase.com:5432/postgres']){
  const plan=prepareProvisioning({...fixture,adminUrl:url}),a=makeProvisioningSecrets(plan,url),b=makeProvisioningSecrets(plan,url);
  assert.notEqual(a.env.COPY_TRADING_CREDENTIAL_KEY,b.env.COPY_TRADING_CREDENTIAL_KEY);
  assert.notEqual(a.env.COPY_TRADING_DATABASE_URL,b.env.COPY_TRADING_DATABASE_URL);
  assert.equal(credentialDatabaseConfig(a.env).role,role);
  assert.match(a.verifier,/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
  assert(!a.verifier.includes(new URL(a.env.COPY_TRADING_DATABASE_URL).password));
  assert.equal(a.entries.filter(v=>v.type==='sensitive').length,2);
  assert(a.entries.every(v=>v.target.length===1&&v.target[0]==='production'));
  assert(a.entries.filter(v=>v.key.endsWith('_ENABLED')||v.key.endsWith('_CONTROLS')).every(v=>v.value==='false'));
 }
});

test('auto selects only the saved reporting App ID, never a PAT',()=>{
 const plan=prepareProvisioning({...fixture,patAppId:'auto'});assert.equal(plan.patAppId,patAppId);assert.equal(plan.fromReporting,true);
 assert.throws(()=>prepareProvisioning({...fixture,patAppId:'auto',row:{...fixture.row,reporting_app_id_candidate:null}}),/SITE_NOT_READY/);
});
test('supports only verified same-project canonical www redirects',()=>{
 const domain={...fixture.domain,redirect:'www.site-a.example'},redirectDomain={...fixture.domain,name:'www.site-a.example'};
 assert.equal(prepareProvisioning({...fixture,domain,redirectDomain}).domain,'site-a.example');
 for(const change of [{projectId:'prj_other'},{verified:false},{redirect:'other.example'},{gitBranch:'preview'}])
  assert.throws(()=>prepareProvisioning({...fixture,domain,redirectDomain:{...redirectDomain,...change}}),/VERCEL_DOMAIN_MISMATCH/);
});
test('requires production OAuth metadata, not preview-only keys',()=>{
 assert.throws(()=>prepareProvisioning({...fixture,productionEnvKeys:['CLIENT_ID']}),/VERCEL_ENV_CONFLICT/);
});
