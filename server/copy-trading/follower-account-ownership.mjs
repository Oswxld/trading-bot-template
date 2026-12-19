import {validAccountId} from './master-identity.mjs';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const fail=code=>Object.assign(new Error(code),{code});
// Fresh broker ownership only; independent of master config and PAT validity.
export async function verifyFollowerAccountOwnership({accountId,accountType,accessToken},{fetcher=fetch,requireCurrency=false}={}){
 if(!validAccountId(accountId)||!['real','demo'].includes(accountType))throw fail('BAD_REQUEST');
 if(typeof accessToken!=='string'||!TOKEN.test(accessToken))throw fail('GENUINE_SESSION_REQUIRED');
 // Revocation must remain possible when PAT, master config, encryption key,
 // or account trading status changes. Only ownership and mode are required.
 let data;
 try{
  const response=await fetcher('https://api.derivws.com/trading/v1/options/accounts',{method:'GET',headers:{Authorization:'Bearer '+accessToken,Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  if([401,403].includes(response.status))throw fail('GENUINE_SESSION_REQUIRED');
  if(!response.ok)throw fail('ACCOUNT_VERIFICATION_UNAVAILABLE');
  data=await response.json();
 }catch(e){throw fail(e?.code==='GENUINE_SESSION_REQUIRED'?e.code:'ACCOUNT_VERIFICATION_UNAVAILABLE');}
 if(!Array.isArray(data?.data))throw fail('ACCOUNT_VERIFICATION_UNAVAILABLE');
 const matches=data.data.filter(a=>a?.account_id===accountId);
 if(matches.length!==1||matches[0].account_type!==accountType)throw fail('FOLLOWER_ACCOUNT_NOT_VERIFIED');
 if(requireCurrency){
  const currency=matches[0].currency;
  if(typeof currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(currency))throw fail('ACCOUNT_VERIFICATION_UNAVAILABLE');
  return Object.freeze({currency});
 }
 return true;
}
