// Server-only master context, bound to a verified site and broker account.
import {createHash} from 'node:crypto';
import {bulkManagementEnabled,bulkProfileIdentity,readBulkProfile,readBulkRelationship} from './bulk-profile-store.mjs';
import {verifyBulkSite} from './bulk-site-registry.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
const scopes=new WeakMap();
// Only the specific server-created environment for one order can consume
// the ownership result. Dashboard, follower and other scopes never inherit it.
const orderChecks = new WeakMap();
const tokenId = token => createHash('sha256').update(token).digest('hex');
const fail=()=>Object.assign(Error('BULK_MASTER_UNVERIFIED'),{code:'BULK_MASTER_UNVERIFIED'});
export const BULK_MASTER_READ=`select account_id,account_type,currency,active from copy_trading_private.master_profiles
 where tenant_role=session_user and account_id=$1 and account_type=$2`;
export const bulkModeEnabled=(env,mode)=>['demo','real'].includes(mode)&&bulkManagementEnabled(env)&&env.COPY_TRADING_DASHBOARD_ENABLED==='true'&&
 env.COPY_TRADING_MASTER_BROADCAST_CONTROLS==='true'&&env['COPY_TRADING_BULK_'+mode.toUpperCase()+'_ENABLED']==='true';
export const bulkMasterBinding=env=>scopes.get(env);
export const bulkMasterScope=env=>{const s=scopes.get(env);return s?.kind==='master'?s:undefined;};
async function registered(query,accountId,mode,currency){
 const {rows}=await query(BULK_MASTER_READ,[accountId,mode]);
 if(!Array.isArray(rows)||rows.length>1)throw fail();
 const r=rows[0];
 if(!r)return false;
 if(r.account_id!==accountId||r.account_type!==mode||r.currency!==currency||typeof r.active!=='boolean')throw fail();
 return r.active;
}
export async function verifyBulkMasterContext({env,query,accountId,mode,accessToken,fetcher=fetch,operationId,revision}){
 if(!bulkModeEnabled(env,mode))throw fail();
 const site=await verifyBulkSite({env,query});
 const {currency}=await verifyFollowerAccountOwnership({accountId,accountType:mode,accessToken},{fetcher,requireCurrency:true});
 const verifiedAt=Date.now();
 if(!await registered(query,accountId,mode,currency))throw fail();
 const scoped=Object.freeze({...env});
 scopes.set(scoped,Object.freeze({kind:'master',site,accountId,mode,currency}));
 if(operationId && typeof revision === 'string' && /^[1-9]\d{0,9}$/.test(revision)) {
  orderChecks.set(scoped, { operationId, revision, tokenId: tokenId(accessToken), verifiedAt });
 }
 return scoped;
}

export async function verifyMasterOrderAccount({env, accountId, accountType, accessToken, operationId, fetcher}) {
 const check = orderChecks.get(env);
 if (!check) return verifyFollowerAccountOwnership({accountId, accountType, accessToken}, {fetcher, requireCurrency:true});
 orderChecks.delete(env);
 const scope = bulkMasterScope(env);
 if (!scope || scope.accountId !== accountId || scope.mode !== accountType ||
     operationId !== check.operationId || tokenId(accessToken) !== check.tokenId) throw fail();
 const age = Date.now() - check.verifiedAt;
 if (age < 0 || age >= 2000) {
  // A slow registry/revision lookup must not turn into a stale authorization.
  return verifyFollowerAccountOwnership({accountId, accountType, accessToken}, {fetcher, requireCurrency:true});
 }
 const reuse = env.COPY_TRADING_WARM_MASTER_SESSIONS !== 'false' && env.COPY_TRADING_WARM_BROKER_SESSIONS !== 'false';
 const sessionKey = reuse ? createHash('sha256').update(JSON.stringify([
  scope.site, scope.accountId, scope.mode, scope.currency, check.revision, check.tokenId,
 ])).digest('hex') : undefined;
 return {currency:scope.currency, sessionKey};
}
export async function bulkMasterCurrent(env,query){
 const scope=bulkMasterScope(env);
 if(!scope||!bulkModeEnabled(env,scope.mode))return false;
 try{
  await verifyBulkSite({env,query});
  return await registered(query,scope.accountId,scope.mode,scope.currency);
 }catch{return false;}
}

// Capability discovery is read-only. No selection/enrollment is authorized here.
export async function discoverBulkRole({env,query,accountId,accessToken,fetcher=fetch}){
 await verifyBulkSite({env,query});
 if(typeof accessToken!=='string'||! /^[A-Za-z0-9._~+/=-]{1,8192}$/.test(accessToken))throw Object.assign(Error('GENUINE_SESSION_REQUIRED'),{code:'GENUINE_SESSION_REQUIRED'});
 const response=await fetcher('https://api.derivws.com/trading/v1/options/accounts',{
  method:'GET',headers:{Authorization:'Bearer '+accessToken,Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)
 });
 if([401,403].includes(response.status))throw Object.assign(Error('GENUINE_SESSION_REQUIRED'),{code:'GENUINE_SESSION_REQUIRED'});
 if(!response.ok)throw fail();
 const body=await response.json(),matches=Array.isArray(body?.data)?body.data.filter(r=>r?.account_id===accountId):[];
 const account=matches[0];
 if(matches.length!==1||!['demo','real'].includes(account.account_type)||typeof account.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(account.currency))throw fail();
 const mode=account.account_type,master=await registered(query,accountId,mode,account.currency);
 const routed=master&&bulkModeEnabled(env,mode)&&(mode==='demo'?
  env.COPY_TRADING_MANUAL_MASTER_ENDPOINT==='true'&&env.COPY_TRADING_MASTER_DEMO_TRANSPORT==='true':
  account.currency==='USD'&&env.COPY_TRADING_REAL_MASTER_ENDPOINT==='true'&&env.COPY_TRADING_REAL_MASTER_TRANSPORT==='true');
 return {accountId,accountType:mode,role:master?'master':'follower',
  ...(mode==='demo'?{manualMasterOrderEnabled:routed}:{manualRealMasterOrderEnabled:routed}),
  ...(routed&&env.COPY_TRADING_ANALYSIS_MASTER_QUOTES==='true'&&(mode==='real'||(env.COPY_TRADING_DEMO_CONTROLS==='true'&&env.COPY_TRADING_DEMO_ORDER_DISPATCH==='true'))?{analysisMasterQuoteEnabled:true}:{})};
}

// A follower's binding comes only from a verified new selection or from their
// stored relationship; it cannot be used as a master execution scope.
export async function verifyBulkFollowerContext({env,query,accountId,accountType,accessToken,fetcher=fetch,masterAccountId,recordId,activate=false}){
 const id=await bulkProfileIdentity({env,query,accountId,accountType,accessToken,fetcher});
 const existing=await readBulkRelationship(query,accountId,accountType,id.currency);
 const own=await readBulkProfile(query,accountId,accountType);
 if(own?.active)throw fail();
 let master;
 if(masterAccountId!==undefined){
  if(!bulkManagementEnabled(env)||existing||typeof masterAccountId!=='string'||masterAccountId.toUpperCase()===accountId.toUpperCase())throw fail();
  master=await readBulkProfile(query,masterAccountId,accountType);
  if(!master?.active||!master.acceptingFollowers||master.currency!==id.currency)throw fail();
 }else{
  if(!existing||(recordId!==undefined&&existing.recordId!==recordId))throw fail();
  master=existing.master;
 }
 if(activate&&(!bulkManagementEnabled(env)||!bulkModeEnabled(env,accountType)||!master.active))throw fail();
 const scoped=Object.freeze({...env});
 scopes.set(scoped,Object.freeze({kind:'follower',site:id.site,accountId:master.accountId,mode:accountType,currency:id.currency,actorAccountId:accountId}));
 return scoped;
}
export async function verifyBulkMasterManagementContext({env,query,accountId,accountType,accessToken,fetcher=fetch}){
 const id=await bulkProfileIdentity({env,query,accountId,accountType,accessToken,fetcher});
 const master=await readBulkProfile(query,accountId,accountType);
 if(!master?.active||master.currency!==id.currency)throw fail();
 const scoped=Object.freeze({...env});
 scopes.set(scoped,Object.freeze({kind:'master',site:id.site,accountId,mode:accountType,currency:id.currency}));
 return scoped;
}
