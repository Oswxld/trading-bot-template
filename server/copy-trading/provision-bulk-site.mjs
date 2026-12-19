// Operator-only CLI. Never import into an API route or frontend build.
// Creates disabled configuration, not a trading session or broker order.
import {randomBytes,pbkdf2Sync,createHmac,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createCredentialDatabase} from './credential-database.mjs';
import {BULK_SITE_READ} from './bulk-site-registry.mjs';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const APP=/^[A-Za-z0-9_-]{1,128}$/;
const DOMAIN=/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/;
const PROJECT='tspywzqhbrmuwimkvnae';
const refuse=code=>Object.assign(new Error(code),{code});
export const PROVISION_READ=`select r.client_id::text,r.tenant_role::text,r.domain,r.oauth_app_id,r.pat_app_id,
 r.reporting_app_id_candidate,r.source_active,r.enabled,exists(select 1 from pg_catalog.pg_roles p
 where p.rolname=r.tenant_role) as role_exists
 from copy_trading_private.site_registry r where client_id=$1::uuid`;

export function prepareProvisioning({row,siteId,patAppId,adminUrl,projectId,domain,redirectDomain,envKeys,productionEnvKeys}){
 if(patAppId==='auto')patAppId=row?.reporting_app_id_candidate;
 if(!UUID.test(siteId??'')||!row||row.client_id!==siteId||row.tenant_role!=='ct_'+siteId.replaceAll('-','')||
   row.enabled!==false||row.source_active!==true||row.role_exists!==false||row.pat_app_id!==null||
   !APP.test(row.oauth_app_id??'')||!DOMAIN.test(row.domain??'')||!APP.test(patAppId??''))
   throw refuse('SITE_NOT_READY');
 const validDomain=d=>d?.projectId===projectId&&d.verified===true&&!d.gitBranch&&!d.customEnvironmentId;
 if(!/^prj_[A-Za-z0-9]+$/.test(projectId??'')||!validDomain(domain)||domain.name!==row.domain)throw refuse('VERCEL_DOMAIN_MISMATCH');
 // A canonical www/non-www redirect is acceptable only if its destination
 // is independently verified, terminal and attached to this exact project.
 const alias=row.domain.startsWith('www.')?row.domain.slice(4):'www.'+row.domain;
 if(domain.redirect&&(domain.redirect!==alias||!validDomain(redirectDomain)||redirectDomain.name!==alias||redirectDomain.redirect))
   throw refuse('VERCEL_DOMAIN_MISMATCH');
 if(!Array.isArray(envKeys)||envKeys.some(k=>typeof k!=='string'||k.startsWith('COPY_TRADING_'))||
   !Array.isArray(productionEnvKeys)||!['CLIENT_ID','OAUTH_REDIRECT_URI'].every(k=>productionEnvKeys.includes(k)&&envKeys.includes(k)))throw refuse('VERCEL_ENV_CONFLICT');
 let url;
 try{url=new URL(adminUrl);}catch{throw refuse('ADMIN_DATABASE_INVALID');}
 const user=decodeURIComponent(url.username);
 const direct=url.hostname==='db.'+PROJECT+'.supabase.co'&&user==='postgres';
 const pooler=/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname)&&user==='postgres.'+PROJECT;
 if(!['postgres:','postgresql:'].includes(url.protocol)||(!direct&&!pooler)||!url.password||
    url.pathname!=='/postgres'||url.search||url.hash||(url.port&&url.port!=='5432'))throw refuse('ADMIN_DATABASE_INVALID');
 return Object.freeze({siteId,role:row.tenant_role,domain:row.domain,oauthAppId:row.oauth_app_id,patAppId,
  fromReporting:patAppId===row.reporting_app_id_candidate,projectId,pooler});
}

export function makeProvisioningSecrets(plan,adminUrl){
 const url=new URL(adminUrl),password=randomBytes(32).toString('base64url');
 url.username=plan.role+(plan.pooler?'.'+PROJECT:'');url.password=password;
 // PostgreSQL receives a SCRAM verifier rather than the plaintext password.
 const salt=randomBytes(16),rounds=4096;
 const salted=pbkdf2Sync(password,salt,rounds,32,'sha256');
 const stored=createHash('sha256').update(createHmac('sha256',salted).update('Client Key').digest()).digest('base64');
 const server=createHmac('sha256',salted).update('Server Key').digest('base64');salted.fill(0);
 const verifier='SCRAM-SHA-256$'+rounds+':'+salt.toString('base64')+'$'+stored+':'+server;
 const env={COPY_TRADING_PROVIDER:'bulk',COPY_TRADING_SITE_ID:plan.siteId,COPY_TRADING_DATABASE_ROLE:plan.role,
  COPY_TRADING_DATABASE_URL:url.href,COPY_TRADING_DATABASE_PROJECT_REF:PROJECT,
  COPY_TRADING_CREDENTIAL_KEY:randomBytes(32).toString('base64'),COPY_TRADING_PAT_APP_ID:plan.patAppId,
  COPY_TRADING_BULK_MANAGEMENT_ENABLED:'false',COPY_TRADING_BULK_DEMO_ENABLED:'false',COPY_TRADING_BULK_REAL_ENABLED:'false',
  COPY_TRADING_DASHBOARD_ENABLED:'false',COPY_TRADING_MASTER_BROADCAST_CONTROLS:'false'};
 const entries=Object.entries(env).map(([key,value])=>({key,value,target:['production'],
  type:['COPY_TRADING_DATABASE_URL','COPY_TRADING_CREDENTIAL_KEY'].includes(key)?'sensitive':'plain'}));
 return {verifier,env,entries};
}

async function main(){
 const [siteId,projectId,patAppId,teamId,...flags]=process.argv.slice(2);
 if(!UUID.test(siteId??'')||!/^prj_[A-Za-z0-9]+$/.test(projectId??'')||!APP.test(patAppId??'')||
    !/^team_[A-Za-z0-9]+$/.test(teamId??'')||flags.length>1||flags.some(f=>f!=='--apply'))
   throw refuse('USAGE: site UUID, Vercel project ID, selected PAT App ID or auto, team ID, optional --apply');
 const adminUrl=process.env.COPY_TRADING_PROVISION_ADMIN_DATABASE_URL,token=process.env.COPY_TRADING_PROVISION_VERCEL_TOKEN;
 if(!adminUrl||!token)throw refuse('PROVISION_OPERATOR_CREDENTIALS_MISSING');
 // Validate the destination before any network connection with credentials.
 let u;try{u=new URL(adminUrl);}catch{throw refuse('ADMIN_DATABASE_INVALID');}
 const user=decodeURIComponent(u.username);
 if(!['postgres:','postgresql:'].includes(u.protocol)||u.pathname!=='/postgres'||!u.password||u.search||u.hash||
    (u.port&&u.port!=='5432')||!((u.hostname==='db.'+PROJECT+'.supabase.co'&&user==='postgres')||
    (/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)&&user==='postgres.'+PROJECT)))throw refuse('ADMIN_DATABASE_INVALID');
 const postgres=(await import('postgres')).default;
 const api=async(path,method='GET',body)=>{
  const url=new URL(path,'https://api.vercel.com');url.searchParams.set('teamId',teamId);
  const response=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw refuse('VERCEL_REQUEST_FAILED');
  return response.json();
 };
 const db=postgres(adminUrl,{ssl:{rejectUnauthorized:true,servername:u.hostname},max:1,prepare:false,debug:false,connect_timeout:5,idle_timeout:5});
 let stage='READ_ONLY_PREFLIGHT';
 try{
  const rows=await db.unsafe(PROVISION_READ,[siteId]),row=rows[0];
  if(rows.length!==1||!DOMAIN.test(row?.domain??''))throw refuse('SITE_NOT_READY');
  const base='/v9/projects/'+projectId;
  const domain=await api(base+'/domains/'+encodeURIComponent(row.domain));
  const alias=row.domain.startsWith('www.')?row.domain.slice(4):'www.'+row.domain;
  const redirectDomain=domain.redirect===alias?await api(base+'/domains/'+encodeURIComponent(alias)):undefined;
  const vars=await api(base+'/env?decrypt=false');
  if(!Array.isArray(vars.envs)||vars.pagination?.next)throw refuse('VERCEL_ENV_LIST_INCOMPLETE');
  const envKeys=vars.envs.map(v=>v.key),productionEnvKeys=vars.envs.filter(v=>v.target?.includes('production')).map(v=>v.key);
  const plan=prepareProvisioning({row,siteId,patAppId,adminUrl,projectId,domain,redirectDomain,envKeys,productionEnvKeys});
  console.log(JSON.stringify({siteId,domain:plan.domain,role:plan.role,projectId,appIdSource:plan.fromReporting?'reporting candidate':'operator selected',activation:'disabled'}));
  if(!flags.includes('--apply')){console.log('DRY_RUN_ONLY');return;}
  const {verifier,env,entries}=makeProvisioningSecrets(plan,adminUrl);
  stage='DATABASE_PROVISION';
  await db.begin(async tx=>{
   await tx.unsafe("select pg_advisory_xact_lock(hashtextextended('copy-site-onboarding:'||$1::uuid::text,0))",[siteId]);
   const current=(await tx.unsafe(PROVISION_READ+' for update of r',[siteId]))[0];
   const refreshed=prepareProvisioning({row:current,siteId,patAppId,adminUrl,projectId,domain,redirectDomain,envKeys,productionEnvKeys});
   if(refreshed.domain!==plan.domain||refreshed.oauthAppId!==plan.oauthAppId||refreshed.fromReporting!==plan.fromReporting||refreshed.patAppId!==plan.patAppId)throw refuse('SITE_CHANGED');
   // role is derived from a validated UUID; verifier contains only SCRAM ASCII.
   await tx.unsafe("create role "+plan.role+" login inherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls in role copy_trading_store password '"+verifier+"'");
   await tx.unsafe('update copy_trading_private.site_registry set pat_app_id=$2 where client_id=$1::uuid and not enabled',[siteId,plan.patAppId]);
  });
  stage='RESTRICTED_LOGIN_CHECK';
  const restricted=createCredentialDatabase({env,clientFactory:postgres});
  try{
   const {rows}=await restricted.query(BULK_SITE_READ,[siteId]);
   if(rows.length!==1||rows[0].tenant_role!==plan.role||rows[0].pat_app_id!==plan.patAppId||rows[0].enabled!==false||
      rows[0].domain!==plan.domain||rows[0].oauth_app_id!==plan.oauthAppId)throw refuse('RESTRICTED_LOGIN_MISMATCH');
  }finally{await restricted.close();}
  stage='VERCEL_ENV_WRITE';
  const result=await api('/v10/projects/'+projectId+'/env','POST',entries);
  if(result.error||result.failed?.length)throw refuse('VERCEL_ENV_WRITE_UNCERTAIN');
  const after=await api(base+'/env?decrypt=false');
  if(!Array.isArray(after.envs)||!entries.every(e=>after.envs.some(v=>v.key===e.key&&v.target?.includes('production'))))throw refuse('VERCEL_ENV_WRITE_UNCERTAIN');
  console.log('PROVISIONED_DISABLED_NO_DEPLOYMENT');
 }catch{
  // Never print provider errors, SQL statements, connection URLs or secrets.
  throw refuse(stage==='READ_ONLY_PREFLIGHT'?'PREFLIGHT_FAILED':stage+'_FAILED; keep site disabled and inspect configuration before recovery');
 }finally{await db.end({timeout:5});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(error=>{console.error(typeof error?.code==='string'&&/^[A-Z_]+(?:[:;][a-zA-Z0-9_ ,;.-]+)?$/.test(error.code)?error.code:'PROVISION_FAILED');process.exitCode=1;});
}
