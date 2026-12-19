// Server-owned demo-account consent. Does not send or authorize a broker order.
// Existing token registration is not sufficient; start/resume requires separate opt-in.
import {masterConfig,validAccountId} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
export const DEMO_COPY_CONSENT_VERSION='demo-copy-consent-v1';
const fail=code=>Object.assign(new Error(code),{code});
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const states={start:'active',resume:'active',pause:'paused',stop:'stopped'};
const identityWhere="c.tenant_role=session_user and c.record_id=$1::uuid and c.account_id=$2 and c.account_type='demo' and c.currency=$3 and c.master_account_id=$4";
export const DEMO_COPY_STATUS=`select c.record_id,c.account_id,c.currency,c.state as enrollment_state,s.revision as settings_revision,
 a.revision,a.action,a.state,a.settings_revision as consent_settings_revision,a.consent_version,a.changed_at
 from copy_trading_private.follower_credentials c
 left join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 left join lateral(select r.* from copy_trading_private.demo_copy_controls r
  where r.tenant_role=c.tenant_role and r.record_id=c.record_id order by r.revision desc limit 1) a on true
 where ${identityWhere}`;
export const DEMO_COPY_CONTROL=`insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
 select c.record_id,$5::integer,$6::text,$7::integer,$8::text
 from copy_trading_private.follower_credentials c where ${identityWhere}
 returning record_id,revision,action,state,settings_revision as consent_settings_revision,consent_version,changed_at`;
async function identity(args,{env,query,fetcher}){
 const masters=masterConfig(env);
 if(!masters||typeof query!=='function')throw fail('DEMO_COPY_UNAVAILABLE');
 if(args?.accountType!=='demo'||!validAccountId(args.accountId)||!uuid(args.recordId)||
 Object.values(masters).some(id=>id.toUpperCase()===args.accountId.toUpperCase()))throw fail('DEMO_COPY_INVALID');
 const {currency}=await verifyFollowerAccountOwnership(args,{fetcher,requireCurrency:true});
 return {accountId:args.accountId,recordId:args.recordId,accountType:'demo',currency,master:masters.demo};
}
const values=id=>[id.recordId,id.accountId,id.currency,id.master];
function parseStatus(row,id){
 if(!row||row.record_id!==id.recordId||row.account_id!==id.accountId||row.currency!==id.currency||
 !['pending','revoked'].includes(row.enrollment_state)||
 (row.settings_revision!==null&&!int(row.settings_revision,1,2147483647)))throw fail('DEMO_COPY_OUTCOME_UNKNOWN');
 const rev=row.revision??0;
 if(!int(rev,0,2147483647))throw fail('DEMO_COPY_OUTCOME_UNKNOWN');
 if(rev===0){
  if([row.action,row.state,row.consent_settings_revision,row.consent_version,row.changed_at].some(v=>v!==null))throw fail('DEMO_COPY_OUTCOME_UNKNOWN');
 }else if(!Object.hasOwn(states,row.action)||row.state!==states[row.action]||!Number.isFinite(Date.parse(row.changed_at))||
   (row.state==='active'?row.consent_version!==DEMO_COPY_CONSENT_VERSION||!int(row.consent_settings_revision,1,2147483647):row.consent_version!==null||row.consent_settings_revision!==null))
  throw fail('DEMO_COPY_OUTCOME_UNKNOWN');
 const eligible=row.state==='active'&&row.enrollment_state==='pending'&&row.settings_revision===row.consent_settings_revision;
 return Object.freeze({recordId:id.recordId,accountId:id.accountId,accountType:'demo',currency:id.currency,
  revision:rev,state:row.state??'inactive',enrollmentState:row.enrollment_state,settingsRevision:row.settings_revision,
  consentSettingsRevision:row.consent_settings_revision,consentCurrent:eligible,executionEnabled:false});
}
async function readBound(id,query){
 let rows;
 try{({rows}=await query(DEMO_COPY_STATUS,values(id)));}catch{throw fail('DEMO_COPY_UNAVAILABLE');}
 if(!Array.isArray(rows)||rows.length!==1)throw fail('DEMO_COPY_UNAVAILABLE');
 return parseStatus(rows[0],id);
}
export async function demoCopyConsent(args,{env=process.env,query,fetcher=fetch}={}){
 if(env.COPY_TRADING_DEMO_CONTROLS!=='true')throw fail('DEMO_COPY_UNAVAILABLE');
 const id=await identity(args,{env,query,fetcher});
 if(args.action==='read')return readBound(id,query);
 const active=['start','resume'].includes(args.action);
 if(!Object.hasOwn(states,args.action)||!int(args.expectedRevision,0,2147483646)||
  (active?args.consentVersion!==DEMO_COPY_CONSENT_VERSION||args.accepted!==true||!int(args.expectedSettingsRevision,1,2147483647):
   args.consentVersion!==undefined||args.accepted!==undefined||args.expectedSettingsRevision!==undefined))
  throw fail('DEMO_COPY_INVALID');
 const prior=await readBound(id,query);
 const allowed=prior.state==='inactive'?['start','stop']:prior.state==='stopped'?['start']:prior.state==='paused'?['resume','stop']:['pause','stop'];
 if(prior.revision!==args.expectedRevision||!allowed.includes(args.action)||
   (active&&(prior.enrollmentState!=='pending'||prior.settingsRevision!==args.expectedSettingsRevision)))throw fail('DEMO_COPY_CONFLICT');
 let rows;
 try{({rows}=await query(DEMO_COPY_CONTROL,[...values(id),prior.revision+1,args.action,
  active?args.expectedSettingsRevision:null,active?DEMO_COPY_CONSENT_VERSION:null]));}catch{throw fail('DEMO_COPY_OUTCOME_UNKNOWN');}
 const r=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||r.record_id!==id.recordId||r.revision!==prior.revision+1||
  r.action!==args.action||r.state!==states[args.action]||
  r.consent_settings_revision!==(active?args.expectedSettingsRevision:null)||
  r.consent_version!==(active?DEMO_COPY_CONSENT_VERSION:null)||!Number.isFinite(Date.parse(r.changed_at)))throw fail('DEMO_COPY_OUTCOME_UNKNOWN');
 const result=await readBound(id,query);
 if(result.revision!==r.revision||result.state!==r.state||(active&&!result.consentCurrent))throw fail('DEMO_COPY_OUTCOME_UNKNOWN');
 return result;
}
