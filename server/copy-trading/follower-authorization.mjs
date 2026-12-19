// Read-only follower enrollment preflight. No credential persistence,
// public token intake, subscription activation, or purchases in this phase.
import {bulkCopySelected} from './copy-provider.mjs';
import {bulkMasterBinding} from './bulk-master-context.mjs';
import {masterConfig,validAccountId} from './master-identity.mjs';
const ACCOUNT_URL='https://api.derivws.com/trading/v1/options/accounts';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const APP=/^[A-Za-z0-9_-]{1,128}$/;
const error=code=>Object.assign(new Error(code),{code});
export const COPY_CONSENT_VERSION='copy-trading-consent-v1';
const credential=value=>typeof value==='string'&&TOKEN.test(value);
export function followerConfig(env=process.env){
 const masters=masterConfig(env),appId=env.COPY_TRADING_PAT_APP_ID?.trim();
 if(!masters||!APP.test(appId??''))return null;
 return Object.freeze({masters,appId});
}
async function accountForToken({token,accountId,appId,fetcher,kind}){
 let response,data;
 try{
  response=await fetcher(ACCOUNT_URL,{method:'GET',headers:{
   Authorization:'Bearer '+token,Accept:'application/json',
   ...(appId?{'Deriv-App-ID':appId}:{})
  },cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  if([401,403,404].includes(response.status))throw error(kind==='pat'?'FOLLOWER_CREDENTIAL_REJECTED':'GENUINE_SESSION_REQUIRED');
  if(!response.ok)throw error('BROKER_VERIFICATION_UNAVAILABLE');
  data=await response.json();
 }catch(e){
  // Never propagate raw upstream errors: they can contain credentials.
  throw error(['FOLLOWER_CREDENTIAL_REJECTED','GENUINE_SESSION_REQUIRED'].includes(e?.code)?e.code:'BROKER_VERIFICATION_UNAVAILABLE');
 }
 if(!Array.isArray(data?.data))throw error('BROKER_VERIFICATION_UNAVAILABLE');
 const matches=data.data.filter(row=>row?.account_id===accountId);
 if(matches.length!==1)throw error('FOLLOWER_ACCOUNT_NOT_VERIFIED');
 const row=matches[0];
 if(row.status!=='active'||!['real','demo'].includes(row.account_type)||typeof row.currency!=='string'||!/^[A-Z0-9]{2,12}$/.test(row.currency))throw error('FOLLOWER_ACCOUNT_NOT_VERIFIED');
 return {accountId:row.account_id,accountType:row.account_type,currency:row.currency};
}
export async function verifyFollowerAuthorization({accountId,accountType,accessToken,pat,consent},{env=process.env,fetcher=fetch}={}){
 const config=followerConfig(env);
 if(!config)throw error('FOLLOWER_AUTHORIZATION_DISABLED');
 if(!validAccountId(accountId)||![ 'real','demo'].includes(accountType))throw error('FOLLOWER_ACCOUNT_NOT_VERIFIED');
 if(Object.values(config.masters).some(master=>master.toUpperCase()===accountId.toUpperCase()))throw error('MASTER_CANNOT_FOLLOW');
 // Consent must be explicit and specific to the exact selected account/mode.
 // This is not a durable consent record and never enables purchases.
 if(consent?.accepted!==true||consent.version!==COPY_CONSENT_VERSION||consent.accountId!==accountId||consent.accountType!==accountType)throw error('FOLLOWER_CONSENT_REQUIRED');
 if(bulkCopySelected(env)){
  const scope=bulkMasterBinding(env);
  if(scope?.kind!=='follower'||scope.actorAccountId!==accountId||scope.mode!==accountType||
   consent.masterAccountId!==scope.accountId)throw error('FOLLOWER_CONSENT_REQUIRED');
 }
 if(!credential(accessToken))throw error('GENUINE_SESSION_REQUIRED');
 if(!credential(pat)||pat===accessToken)throw error('FOLLOWER_CREDENTIAL_REJECTED');
 const session=await accountForToken({token:accessToken,accountId,fetcher,kind:'oauth'});
 if(session.accountType!==accountType)throw error('FOLLOWER_ACCOUNT_NOT_VERIFIED');
 const candidate=await accountForToken({token:pat,accountId,appId:config.appId,fetcher,kind:'pat'});
 if(candidate.accountType!==session.accountType||candidate.currency!==session.currency)throw error('FOLLOWER_ACCOUNT_NOT_VERIFIED');
 // Deriv documents trade as the required scope for GET /options/accounts.
 // Success demonstrates that this credential can access the selected account
 // on that endpoint; it does not prove PAT provenance, least-privilege
 // scopes, lifetime, bulk-purchase eligibility, or continued validity.
 return Object.freeze({...candidate,consentVersion:COPY_CONSENT_VERSION,accountAccessVerified:true,
  credentialKindVerified:false,consentPersisted:false,credentialStored:false,executionAuthorized:false});
}
