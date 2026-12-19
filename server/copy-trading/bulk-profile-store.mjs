import {verifyBulkSite,bulkSiteConfig} from './bulk-site-registry.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {validAccountId} from './master-identity.mjs';
import {BULK_PROFILE_READ,BULK_PROFILE_LIST,BULK_PROFILE_REGISTER,BULK_PROFILE_UPDATE,BULK_PROFILE_DEACTIVATE,BULK_RELATIONSHIP_READ} from './bulk-profile-queries.mjs';
export const bulkManagementEnabled=env=>!!bulkSiteConfig(env)&&env.COPY_TRADING_BULK_MANAGEMENT_ENABLED==='true';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fail=code=>Object.assign(Error(code),{code});
export const validDisplayName=v=>typeof v==='string'&&v===v.trim()&&v.length>=1&&v.length<=80&&!/[\x00-\x1f\x7f]/.test(v);
export function parseBulkProfile(row){
 if(!row||!UUID.test(row.master_id)||!validAccountId(row.account_id)||!['demo','real'].includes(row.account_type)||
 typeof row.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(row.currency)||!validDisplayName(row.display_name)||
 typeof row.active!=='boolean'||typeof row.accepting_followers!=='boolean'||typeof row.is_default!=='boolean'||
 (!row.active&&row.accepting_followers))throw fail('BULK_PROFILE_UNVERIFIED');
 return Object.freeze({masterId:row.master_id,accountId:row.account_id,accountType:row.account_type,currency:row.currency,
  displayName:row.display_name,active:row.active,acceptingFollowers:row.accepting_followers,isDefault:row.is_default});
}
export async function readBulkProfile(query,accountId,mode){
 const {rows}=await query(BULK_PROFILE_READ,[accountId,mode]);
 if(!Array.isArray(rows)||rows.length>1)throw fail('BULK_PROFILE_UNVERIFIED');
 if(!rows.length)return null;
 const profile=parseBulkProfile(rows[0]);
 if(profile.accountId!==accountId||profile.accountType!==mode)throw fail('BULK_PROFILE_UNVERIFIED');
 return profile;
}
export async function readBulkRelationship(query,accountId,mode,currency){
 const {rows}=await query(BULK_RELATIONSHIP_READ,[accountId,mode]);
 if(!Array.isArray(rows)||rows.length>1)throw fail('BULK_PROFILE_UNVERIFIED');
 if(!rows.length)return null;
 const r=rows[0];
 if(!UUID.test(r.record_id)||r.account_id!==accountId||r.account_type!==mode||r.currency!==currency||r.master_currency!==currency||
 !validAccountId(r.master_account_id)||accountId.toUpperCase()===r.master_account_id.toUpperCase()||!Number.isFinite(Date.parse(r.consent_at)))throw fail('BULK_PROFILE_UNVERIFIED');
 const master=parseBulkProfile({...r,account_id:r.master_account_id});
 return Object.freeze({recordId:r.record_id,consentAt:new Date(r.consent_at).toISOString(),master});
}
export async function bulkProfileIdentity({env,query,accountId,accountType,accessToken,fetcher=fetch}){
 if(!validAccountId(accountId)||!['demo','real'].includes(accountType))throw fail('BULK_PROFILE_INVALID');
 const site=await verifyBulkSite({env,query});
 const {currency}=await verifyFollowerAccountOwnership({accountId,accountType,accessToken},{fetcher,requireCurrency:true});
 // Existing USD dashboard and real master routes use integer US cents.
 if(currency!=='USD')throw fail('BULK_CURRENCY_UNSUPPORTED');
 return {site,accountId,accountType,currency};
}
export async function manageBulkProfile(args,{env,query,fetcher=fetch}){
 if(!bulkManagementEnabled(env))throw fail('BULK_MANAGEMENT_UNAVAILABLE');
 const id=await bulkProfileIdentity({...args,env,query,fetcher});
 const {accountId,accountType,currency}=id;
 const own=await readBulkProfile(query,accountId,accountType);
 if(own&&own.currency!==currency)throw fail('BULK_PROFILE_UNVERIFIED');
 const relationship=await readBulkRelationship(query,accountId,accountType,currency);
 if(own?.active&&relationship)throw fail('BULK_PROFILE_UNVERIFIED');
 if(args.action==='read'){
  const {rows}=await query(BULK_PROFILE_LIST,[accountType,currency,args.search,args.offset]);
  if(!Array.isArray(rows)||rows.length>26)throw fail('BULK_PROFILE_UNVERIFIED');
  const masters=rows.map(parseBulkProfile);
  if(masters.some(m=>m.accountType!==accountType||m.currency!==currency||!m.active||!m.acceptingFollowers))throw fail('BULK_PROFILE_UNVERIFIED');
  return {accountId,accountType,currency,profile:own,relationship,masters:masters.slice(0,25),hasMore:masters.length>25,offset:args.offset};
 }
 let statement,values;
 if(args.action==='register'){
  if(own?.active||relationship||!validDisplayName(args.displayName))throw fail('BULK_ROLE_CONFLICT');
  statement=BULK_PROFILE_REGISTER;values=[accountId,accountType,currency,args.displayName];
 }else if(args.action==='update'){
  if(!own?.active||relationship||!validDisplayName(args.displayName)||typeof args.acceptingFollowers!=='boolean')throw fail('BULK_ROLE_CONFLICT');
  statement=BULK_PROFILE_UPDATE;values=[accountId,accountType,args.displayName,args.acceptingFollowers];
 }else if(args.action==='deactivate'){
  if(!own?.active||relationship)throw fail('BULK_ROLE_CONFLICT');
  statement=BULK_PROFILE_DEACTIVATE;values=[accountId,accountType];
 }else throw fail('BULK_PROFILE_INVALID');
 const {rows}=await query(statement,values);
 if(Array.isArray(rows)&&rows.length===0)throw fail('BULK_ROLE_CONFLICT');
 if(!Array.isArray(rows)||rows.length!==1)throw fail('BULK_PROFILE_UNVERIFIED');
 const profile=parseBulkProfile(rows[0]);
 if(profile.accountId!==accountId||profile.accountType!==accountType||profile.currency!==currency||
 profile.active!==(args.action!=='deactivate')||profile.acceptingFollowers!==(args.action==='update'&&args.acceptingFollowers)||
 (args.action!=='deactivate'&&profile.displayName!==args.displayName))throw fail('BULK_PROFILE_UNVERIFIED');
 return {accountId,accountType,profile};
}
