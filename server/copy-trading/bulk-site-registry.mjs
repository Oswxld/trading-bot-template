// Private server-side binding of a white-label deployment to one Dwellio client.
// No API routing or activation: Phase 2 must use this verified site context.
import {configuredIdentityOrigin} from '../third-party/identity-origin.mjs';
import {bulkCopySelected} from './copy-provider.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const APP=/^[A-Za-z0-9_-]{1,128}$/;
const canonical=host=>host.toLowerCase().replace(/^www\./,'');
const fail=()=>Object.assign(Error('BULK_SITE_UNVERIFIED'),{code:'BULK_SITE_UNVERIFIED'});
export const BULK_SITE_READ=`select client_id::text,tenant_role::text,domain,oauth_app_id,pat_app_id,enabled
 from copy_trading_private.site_registry where client_id=$1::uuid and tenant_role=session_user`;
export function bulkSiteConfig(env=process.env){
 const id=env.COPY_TRADING_SITE_ID?.trim(),origin=configuredIdentityOrigin(env),oauthAppId=env.CLIENT_ID?.trim(),patAppId=env.COPY_TRADING_PAT_APP_ID?.trim();
 if(!bulkCopySelected(env)||!UUID.test(id??'')||!origin||!APP.test(oauthAppId??'')||!APP.test(patAppId??''))return null;
 const tenantRole='ct_'+id.replaceAll('-','');
 if(env.COPY_TRADING_DATABASE_ROLE!==tenantRole)return null;
 return Object.freeze({id,origin,tenantRole,oauthAppId,patAppId});
}
export async function verifyBulkSite({env=process.env,query}={}){
 const c=bulkSiteConfig(env);
 if(!c||typeof query!=='function')throw fail();
 let rows;
 try{rows=(await query(BULK_SITE_READ,[c.id])).rows;}catch{throw fail();}
 const r=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||r.client_id!==c.id||r.tenant_role!==c.tenantRole||
  r.enabled!==true||typeof r.domain!=='string'||! /^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(r.domain)||
  canonical(r.domain)!==canonical(new URL(c.origin).hostname)||r.oauth_app_id!==c.oauthAppId||r.pat_app_id!==c.patAppId)throw fail();
 return c;
}
