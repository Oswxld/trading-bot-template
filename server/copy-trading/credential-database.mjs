// Server only. Accept an explicitly pinned PostgreSQL client factory.
// Never connect as a database owner or shared service-role identity.
import {PENDING_ENROLLMENT_INSERT} from './credential-store.mjs';
import {PENDING_ENROLLMENT_REVOKE} from './follower-revocation.mjs';
import {PENDING_ENROLLMENT_STATUS} from './follower-enrollment-status.mjs';
import {COPY_SETTINGS_READ,COPY_SETTINGS_INSERT,COPY_SETTINGS_UPDATE} from './copy-settings-store.mjs';
import {PAPER_INTENT_INSERT} from './paper-copy-store.mjs';
import {PAPER_FOLLOWER_CANDIDATES} from './paper-follower-routing.mjs';
import {PAPER_SESSION_INSERT,PAPER_RESERVATION_INSERT,PAPER_SETTLEMENT_INSERT} from './paper-execution-store.mjs';
import {PAPER_CONTROL_INSERT} from './paper-session-control.mjs';
import {PAPER_FOLLOWER_SESSION_READ} from './paper-follower-session.mjs';
import {PAPER_BROADCAST_INSERT,PAPER_BROADCAST_READ} from './paper-master-broadcast.mjs';
import {MASTER_ORDER_CLAIM,REAL_MASTER_ORDER_CLAIM} from './master-order-claim.mjs';
import {REAL_COPY_STATUS,REAL_COPY_CONTROL} from './real-copy-consent.mjs';
import {REAL_COPY_CANDIDATES,REAL_COPY_CANDIDATES_PAGE,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT,REAL_COPY_SETTLEMENT,REAL_COPY_OPEN} from './real-copy-orders.mjs';
import {DEMO_COPY_STATUS,DEMO_COPY_CONTROL} from './demo-copy-consent.mjs';
import {DEMO_COPY_CANDIDATES,DEMO_COPY_CANDIDATES_PAGE,DEMO_COPY_RESERVE,DEMO_COPY_CREDENTIAL,DEMO_COPY_CURRENT,DEMO_COPY_RECEIPT,DEMO_COPY_SETTLEMENT,DEMO_COPY_OPEN} from './demo-copy-orders.mjs';
import {DEMO_DASHBOARD_SUMMARY,REAL_DASHBOARD_SUMMARY,DEMO_DASHBOARD_FOLLOWERS,REAL_DASHBOARD_FOLLOWERS,DEMO_DASHBOARD_TRADES,REAL_DASHBOARD_TRADES} from './broker-copy-dashboard.mjs';
import {MASTER_BROKER_BROADCAST_READ,MASTER_BROKER_BROADCAST_WRITE} from './broker-master-broadcast.mjs';
import {BALANCE_SHARE_READ,BALANCE_SHARE_WRITE,BALANCE_SHARE_CREDENTIAL} from './follower-balance-sharing.mjs';
import {bulkCopySelected} from './copy-provider.mjs';
import {BULK_PROFILE_READ,BULK_PROFILE_LIST,BULK_RELATIONSHIP_READ,BULK_PROFILE_REGISTER,BULK_PROFILE_UPDATE,BULK_PROFILE_DEACTIVATE,BULK_PROFILE_LOCK,BULK_BROADCAST_WRITE} from './bulk-profile-queries.mjs';
import {BULK_MASTER_READ} from './bulk-master-context.mjs';
import {BULK_SITE_READ} from './bulk-site-registry.mjs';
import {rootCertificates} from 'node:tls';
import {SUPABASE_ROOT_CA} from './supabase-root-ca.mjs';
const fail=code=>Object.assign(new Error(code),{code});
// Fixed categories only. Never pass through driver messages, hostnames,
// credentials, SQL parameters or stack traces.
export function credentialDatabaseDiagnostic(error){
 const code=error?.code;
 if(code==='CREDENTIAL_DATABASE_ROLE_UNSAFE')return 'COPY_DATABASE_ROLE_UNSAFE';
 if(code==='CREDENTIAL_DATABASE_DISABLED')return 'COPY_CONFIGURATION_UNAVAILABLE';
 if(['28P01','28000'].includes(code)||(/^(XX000|08P01)$/.test(code??'')&&/tenant or user not found|authentication failed|password authentication failed/i.test(error?.message??'')))return 'COPY_DATABASE_AUTH_FAILED';
 if(['SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code))return 'COPY_DATABASE_TLS_FAILED';
 if(['CONNECT_TIMEOUT','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','CONNECTION_CLOSED'].includes(code))return 'COPY_DATABASE_CONNECTION_FAILED';
 if(['42501','42P01','42703','3F000'].includes(code))return 'COPY_DATABASE_SCHEMA_FAILED';
 return 'COPY_DATABASE_UNAVAILABLE';
}
const ROLE=/^ct_[a-z0-9_]{1,59}$/;
const HOST=/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;
const ROLE_CHECK=`select session_user::text as login_role, current_user::text as effective_role,
 not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication) as restricted,
 pg_catalog.pg_has_role(current_user,'copy_trading_store','USAGE') as store_member,
 not exists(select 1 from pg_catalog.pg_roles other
  where other.rolname not in (current_user,'copy_trading_store')
  and pg_catalog.pg_has_role(current_user,other.oid,'MEMBER')) as isolated,
 pg_catalog.row_security_active('copy_trading_private.follower_credentials'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'copy_trading_private.follower_credentials','INSERT') as can_insert,
 not pg_catalog.has_table_privilege(current_user,'copy_trading_private.follower_credentials','UPDATE,DELETE,TRUNCATE') as no_mutations,
 not exists(select 1 from pg_catalog.pg_attribute a
 where a.attrelid='copy_trading_private.follower_credentials'::regclass and a.attnum>0 and not a.attisdropped
 and pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE') <>
 (a.attname in ('credential_envelope','state','revoked_at'))) as revoke_columns_only
 from pg_catalog.pg_roles r where r.rolname=current_user`;
const SETTINGS_ROLE_CHECK=`select
 pg_catalog.row_security_active('copy_trading_private.follower_settings'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'copy_trading_private.follower_settings','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'copy_trading_private.follower_settings','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a
 where a.attrelid='copy_trading_private.follower_settings'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT') <>
 (a.attname in ('record_id','sizing_mode','fixed_stake_minor','multiplier_minor','max_stake_minor','max_concurrent','stop_loss_minor','take_profit_minor'))
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE') <>
 (a.attname in ('revision','sizing_mode','fixed_stake_minor','multiplier_minor','max_stake_minor','max_concurrent','stop_loss_minor','take_profit_minor')))) as columns_safe`;
const PAPER_ROLE_CHECK=`select
 pg_catalog.row_security_active('copy_trading_private.paper_copy_intents'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'copy_trading_private.paper_copy_intents','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'copy_trading_private.paper_copy_intents','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a
 where a.attrelid='copy_trading_private.paper_copy_intents'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT') <>
 (a.attname in ('intent_id','record_id','settings_revision','master_account_id','master_contract_id','master_transaction_id','follower_account_id','currency','master_stake_minor','stake_minor','market','contract_type','duration_ticks','barrier','purchase_at')))) as columns_safe`;
// Only these fixed schema identifiers are used to generate role checks.
const executionChecks=[
 ['paper_sessions',['session_id','record_id','settings_revision','initial_balance_minor']],
 ['paper_reservations',['session_id','intent_id','hypothetical_payout_minor','opening_sequence']],
 ['paper_settlements',['intent_id','market','tick_sequences','tick_digits']],
 ['paper_session_controls',['session_id','revision','action']],
 ['paper_master_broadcast',['master_account_id','revision','action']],
 ['master_order_claims',['operation_id','account_id','fingerprint','stake_minor','currency']]
].map(([table,columns])=>{
 const name='copy_trading_private.'+table;
 return `select pg_catalog.row_security_active('${name}'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'${name}','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'${name}','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a
 where a.attrelid='${name}'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT') <>
 (a.attname in (${columns.map(c=>"'"+c+"'").join(',')})))) as columns_safe`;
});
const REAL_CONTROL_ROLE_CHECK=`select
 pg_catalog.row_security_active('copy_trading_private.real_copy_controls'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'copy_trading_private.real_copy_controls','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'copy_trading_private.real_copy_controls','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a
 where a.attrelid='copy_trading_private.real_copy_controls'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT') <>
 (a.attname in ('record_id','revision','action','settings_revision','consent_version')))) as columns_safe`;
const realOrderRoleChecks=[
 ['real_master_order_claims',['operation_id','account_id','fingerprint','stake_minor','currency']],
 ['real_copy_orders',['order_id','record_id','settings_revision','consent_revision','master_contract_id','master_transaction_id','master_purchase_at','master_stake_minor','stake_minor','market','contract_type','duration_ticks','barrier']],
 ['real_copy_receipts',['order_id','contract_id','transaction_id','purchase_at']],
 ['real_copy_settlements',['order_id','sell_transaction_id','sell_price_minor','profit_minor']]
].map(([table,columns])=>{
 const name='copy_trading_private.'+table;
 return `select pg_catalog.row_security_active('${name}'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'${name}','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'${name}','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a
 where a.attrelid='${name}'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT') <>
 (a.attname in (${columns.map(c=>"'"+c+"'").join(',')})))) as columns_safe`;
});
const DEMO_CONTROL_ROLE_CHECK=REAL_CONTROL_ROLE_CHECK.replaceAll('real_copy_controls','demo_copy_controls');
const demoOrderRoleChecks=realOrderRoleChecks.slice(1).map(sql=>sql.replaceAll('real_copy_','demo_copy_'));
const managementChecks=[
 ['master_broker_broadcast',['master_account_id','account_type','revision','action']],
 ['follower_balance_shares',['record_id','revision','allowed']]
].map(([table,columns])=>{
 const name='copy_trading_private.'+table;
 return `select pg_catalog.row_security_active('${name}'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'${name}','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'${name}','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a where a.attrelid='${name}'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT')<>(a.attname in (${columns.map(c=>"'"+c+"'").join(',')})))) as columns_safe`;
});
const profileParams=new Map([[BULK_PROFILE_READ,2],[BULK_PROFILE_LIST,4],[BULK_RELATIONSHIP_READ,2],[BULK_PROFILE_REGISTER,4],[BULK_PROFILE_UPDATE,4],[BULK_PROFILE_DEACTIVATE,2],[BULK_BROADCAST_WRITE,4]]);
const profileWrites=new Set([BULK_PROFILE_REGISTER,BULK_PROFILE_UPDATE,BULK_PROFILE_DEACTIVATE,BULK_BROADCAST_WRITE]);
const profileRoleCheck=`select pg_catalog.row_security_active('copy_trading_private.master_profiles'::regclass) as rls_active,
 pg_catalog.has_table_privilege(current_user,'copy_trading_private.master_profiles','SELECT') as can_read,
 not pg_catalog.has_table_privilege(current_user,'copy_trading_private.master_profiles','INSERT,UPDATE,DELETE,TRUNCATE') as restricted,
 not exists(select 1 from pg_catalog.pg_attribute a where a.attrelid='copy_trading_private.master_profiles'::regclass and a.attnum>0 and not a.attisdropped
 and (pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')<>(a.attname in ('display_name','active','accepting_followers'))
 or pg_catalog.has_column_privilege(current_user,a.attrelid,a.attnum,'INSERT')<>(a.attname in ('account_id','account_type','currency','display_name')))) as columns_safe`;
const dashboardParams=new Map([[DEMO_DASHBOARD_SUMMARY,2],[REAL_DASHBOARD_SUMMARY,2],[DEMO_DASHBOARD_FOLLOWERS,4],[REAL_DASHBOARD_FOLLOWERS,4],[DEMO_DASHBOARD_TRADES,3],[REAL_DASHBOARD_TRADES,3],
 [MASTER_BROKER_BROADCAST_READ,2],[MASTER_BROKER_BROADCAST_WRITE,4],[BALANCE_SHARE_READ,3],[BALANCE_SHARE_WRITE,5],[BALANCE_SHARE_CREDENTIAL,4]]);
export function credentialDatabaseConfig(env=process.env){
 const role=env.COPY_TRADING_DATABASE_ROLE?.trim(),raw=env.COPY_TRADING_DATABASE_URL;
 if(!ROLE.test(role??'')||typeof raw!=='string'||raw.length>4096)throw fail('CREDENTIAL_DATABASE_DISABLED');
 let url,user,password;
 try{url=new URL(raw);user=decodeURIComponent(url.username);password=decodeURIComponent(url.password);}
 catch{throw fail('CREDENTIAL_DATABASE_DISABLED');}
 const projectRef=env.COPY_TRADING_DATABASE_PROJECT_REF?.trim();
 const supabasePooler=/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname)&&/^[a-z0-9]{20}$/.test(projectRef??'')&&user===role+'.'+projectRef;
 if(!['postgres:','postgresql:'].includes(url.protocol)||!HOST.test(url.hostname)||
    (user!==role&&!supabasePooler)||!password||!/^\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname)||
    url.search||url.hash||(url.port&&(Number(url.port)<1||Number(url.port)>65535)))throw fail('CREDENTIAL_DATABASE_DISABLED');
 const ca=env.COPY_TRADING_DATABASE_CA?.trim();
 if(ca&&(!ca.startsWith('-----BEGIN CERTIFICATE-----')||!ca.endsWith('-----END CERTIFICATE-----')||ca.length>65536))throw fail('CREDENTIAL_DATABASE_DISABLED');
 const supabaseDirect=/^[a-z0-9]{20}$/.test(projectRef??'')&&url.hostname==='db.'+projectRef+'.supabase.co'&&user===role;
 const trustedCa=ca||(supabasePooler||supabaseDirect?[...rootCertificates,SUPABASE_ROOT_CA]:undefined);
 return {url:url.href,role,options:{ssl:{rejectUnauthorized:true,servername:url.hostname,...(trustedCa?{ca:trustedCa}:{})},
  max:1,prepare:false,connect_timeout:5,idle_timeout:5,debug:false,
  connection:{application_name:'copy-trading-enrollment',statement_timeout:5000,lock_timeout:2000}}};
}
function verifyRole(rows,role){
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||row.login_role!==role||row.effective_role!==role||
    !['restricted','store_member','isolated','rls_active','can_insert','no_mutations','revoke_columns_only'].every(k=>row[k]===true))
  throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
}
export function createCredentialDatabase({env=process.env,clientFactory,reuseClient=false}={}){
 if(typeof clientFactory!=='function')throw fail('CREDENTIAL_DATABASE_DISABLED');
 const config=credentialDatabaseConfig(env);
 const rawPool=env.COPY_TRADING_DATABASE_POOL_SIZE??'12';
 const poolSize=/^[0-9]{1,2}$/.test(rawPool)&&Number(rawPool)>=1&&Number(rawPool)<=32?Number(rawPool):12;
 let shared,closed=false;
 return Object.freeze({
  async close(){
   if(closed)return;closed=true;
   if(shared)try{await shared.end({timeout:1});}catch{}
  },
  async query(statement,values){
   // A caller cannot use this adapter as an arbitrary SQL execution surface.
   const paperQuery=statement===PAPER_INTENT_INSERT;
   const routingQuery=statement===PAPER_FOLLOWER_CANDIDATES;
   const bulkClaim=bulkCopySelected(env)&&statement===MASTER_ORDER_CLAIM;
   const executionQuery=!bulkClaim&&[PAPER_SESSION_INSERT,PAPER_RESERVATION_INSERT,PAPER_SETTLEMENT_INSERT,PAPER_CONTROL_INSERT,PAPER_BROADCAST_INSERT,PAPER_BROADCAST_READ,PAPER_FOLLOWER_SESSION_READ,MASTER_ORDER_CLAIM].includes(statement);
   const executionAllowed=(statement===PAPER_SESSION_INSERT&&values?.length===6)||(statement===PAPER_RESERVATION_INSERT&&values?.length===6)||(statement===PAPER_SETTLEMENT_INSERT&&values?.length===4)||(statement===PAPER_CONTROL_INSERT&&values?.length===5)||(statement===PAPER_BROADCAST_INSERT&&values?.length===3)||(statement===PAPER_BROADCAST_READ&&values?.length===1)||(statement===PAPER_FOLLOWER_SESSION_READ&&values?.length===3)||(statement===MASTER_ORDER_CLAIM&&values?.length===5);
   const realOrderQuery=[REAL_MASTER_ORDER_CLAIM,REAL_COPY_CANDIDATES,REAL_COPY_CANDIDATES_PAGE,REAL_COPY_RESERVE,REAL_COPY_CREDENTIAL,REAL_COPY_CURRENT,REAL_COPY_RECEIPT,REAL_COPY_SETTLEMENT,REAL_COPY_OPEN].includes(statement);
   const realOrderAllowed=(statement===REAL_MASTER_ORDER_CLAIM&&values?.length===5)||(statement===REAL_COPY_CANDIDATES&&values?.length===3)||(statement===REAL_COPY_CANDIDATES_PAGE&&values?.length===4)||(statement===REAL_COPY_OPEN&&values?.length===5)||(statement===REAL_COPY_RESERVE&&values?.length===13)||
    ((statement===REAL_COPY_CREDENTIAL||statement===REAL_COPY_CURRENT)&&values?.length===3)||(statement===REAL_COPY_RECEIPT&&values?.length===4)||(statement===REAL_COPY_SETTLEMENT&&values?.length===4);
   const realControlQuery=realOrderQuery||[REAL_COPY_STATUS,REAL_COPY_CONTROL].includes(statement);
   const realControlAllowed=(statement===REAL_COPY_STATUS&&values?.length===4)||(statement===REAL_COPY_CONTROL&&values?.length===8);
   const demoOrderParams=new Map([[DEMO_COPY_CANDIDATES,3],[DEMO_COPY_CANDIDATES_PAGE,4],[DEMO_COPY_RESERVE,13],[DEMO_COPY_CREDENTIAL,3],[DEMO_COPY_CURRENT,3],[DEMO_COPY_OPEN,5],[DEMO_COPY_RECEIPT,4],[DEMO_COPY_SETTLEMENT,4]]);
   const demoOrderQuery=demoOrderParams.has(statement);
   const demoControlQuery=demoOrderQuery||[DEMO_COPY_STATUS,DEMO_COPY_CONTROL].includes(statement);
   const demoAllowed=demoOrderQuery?values?.length===demoOrderParams.get(statement):
    (statement===DEMO_COPY_STATUS&&values?.length===4)||(statement===DEMO_COPY_CONTROL&&values?.length===8);
   const profileQuery=bulkCopySelected(env)&&profileParams.has(statement);
   const profileAllowed=profileQuery&&values?.length===profileParams.get(statement);
   const managementQuery=dashboardParams.has(statement)||profileQuery&&statement===BULK_BROADCAST_WRITE;
   const managementAllowed=managementQuery&&values?.length===dashboardParams.get(statement)&&!(bulkCopySelected(env)&&statement===MASTER_BROKER_BROADCAST_WRITE);
   const demoReportQuery=[DEMO_DASHBOARD_SUMMARY,DEMO_DASHBOARD_FOLLOWERS,DEMO_DASHBOARD_TRADES].includes(statement);
   const realReportQuery=[REAL_DASHBOARD_SUMMARY,REAL_DASHBOARD_FOLLOWERS,REAL_DASHBOARD_TRADES].includes(statement);
   const settingsQuery=demoReportQuery||realReportQuery||demoControlQuery||realControlQuery||paperQuery||routingQuery||executionQuery||[COPY_SETTINGS_READ,COPY_SETTINGS_INSERT,COPY_SETTINGS_UPDATE].includes(statement);
   const settingsAllowed=(statement===COPY_SETTINGS_READ&&values?.length===4)||(statement===COPY_SETTINGS_INSERT&&values?.length===11)||(statement===COPY_SETTINGS_UPDATE&&values?.length===12);
   if(!Array.isArray(values)||!((statement===BULK_SITE_READ&&values.length===1)||(statement===BULK_MASTER_READ&&values.length===2)||(statement===PENDING_ENROLLMENT_INSERT&&values.length===8)||(statement===PENDING_ENROLLMENT_REVOKE&&values.length===3)||(statement===PENDING_ENROLLMENT_STATUS&&values.length===2)||profileAllowed||settingsAllowed||(paperQuery&&values.length===15)||(routingQuery&&values.length===3)||executionAllowed||realControlAllowed||realOrderAllowed||demoAllowed||managementAllowed))throw fail('CREDENTIAL_DATABASE_QUERY_DENIED');
   let client;
   try{
    if(closed)throw fail('CREDENTIAL_DATABASE_UNAVAILABLE');
    client=reuseClient?(shared??=clientFactory(config.url,{...config.options,max:poolSize})):clientFactory(config.url,config.options);
    return await client.begin(async tx=>{
     verifyRole(await tx.unsafe(ROLE_CHECK,[]),config.role);
     if(statement===BULK_SITE_READ||statement===BULK_MASTER_READ){
      const table=statement===BULK_SITE_READ?'copy_trading_private.site_registry':'copy_trading_private.master_profiles';
      const rows=await tx.unsafe(`select pg_catalog.row_security_active('${table}'::regclass) as rls_active,
        pg_catalog.has_table_privilege(current_user,'${table}','SELECT') as can_read,
        not pg_catalog.has_table_privilege(current_user,'${table}','INSERT,UPDATE,DELETE,TRUNCATE') as restricted`,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(profileQuery){
      const rows=await tx.unsafe(profileRoleCheck,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
      if(profileWrites.has(statement))await tx.unsafe(BULK_PROFILE_LOCK,values.slice(0,2));
     }
     if(settingsQuery){
      const rows=await tx.unsafe(SETTINGS_ROLE_CHECK,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(managementQuery)for(const check of managementChecks){
      const rows=await tx.unsafe(check,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(demoControlQuery||demoReportQuery)for(const check of [DEMO_CONTROL_ROLE_CHECK,...((demoOrderQuery||demoReportQuery)?demoOrderRoleChecks:[])]){
      const rows=await tx.unsafe(check,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(realControlQuery||realReportQuery){
      const rows=await tx.unsafe(REAL_CONTROL_ROLE_CHECK,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(realOrderQuery||realReportQuery)for(const check of realOrderRoleChecks){
      const rows=await tx.unsafe(check,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(paperQuery||executionQuery){
      const rows=await tx.unsafe(PAPER_ROLE_CHECK,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     if(executionQuery||bulkClaim)for(const check of bulkClaim?executionChecks.slice(-1):executionChecks){
      const rows=await tx.unsafe(check,[]);
      if(rows.length!==1||!['rls_active','can_read','restricted','columns_safe'].every(k=>rows[0][k]===true))throw fail('CREDENTIAL_DATABASE_ROLE_UNSAFE');
     }
     const rows=await tx.unsafe(statement,values);
     return {rows:Array.from(rows)};
    });
   }catch(e){
    // Preserve only the unique-constraint code expected by enrollment.
    throw Object.assign(fail(['23505','CREDENTIAL_DATABASE_ROLE_UNSAFE'].includes(e?.code)?e.code:'CREDENTIAL_DATABASE_UNAVAILABLE'),{diagnostic:credentialDatabaseDiagnostic(e)});
   }finally{
    if(client&&!reuseClient)try{await client.end({timeout:1});}catch{/* never leak database credentials or raw errors */}
   }
  }
 });
}

