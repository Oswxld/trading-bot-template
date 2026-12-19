import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const PENDING_ENROLLMENT_STATUS=`select record_id,account_id,account_type,state,consent_version,consent_at,execution_enabled
 from copy_trading_private.follower_credentials
 where account_id=$1 and account_type=$2 and state='pending' limit 2`;
export async function getPendingFollowerStatus({accountId,accountType,accessToken},{query,fetcher=fetch}={}){
 if(typeof query!=='function')throw fail('CREDENTIAL_STORE_DISABLED');
 await verifyFollowerAccountOwnership({accountId,accountType,accessToken},{fetcher});
 let result;
 try{result=await query(PENDING_ENROLLMENT_STATUS,[accountId,accountType]);}
 catch{throw fail('ENROLLMENT_STATUS_UNAVAILABLE');}
 const rows=result?.rows;
 if(Array.isArray(rows)&&rows.length===0)return Object.freeze({accountId,accountType,state:'not_pending',executionAuthorized:false});
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||!UUID.test(row?.record_id??'')||row.account_id!==accountId||row.account_type!==accountType||
 row.state!=='pending'||row.execution_enabled!==false||row.consent_version!=='copy-trading-consent-v1'||!Number.isFinite(Date.parse(row.consent_at)))throw fail('ENROLLMENT_STATUS_UNAVAILABLE');
 return Object.freeze({recordId:row.record_id,accountId,accountType,state:'pending',consentVersion:row.consent_version,consentAt:new Date(row.consent_at).toISOString(),executionAuthorized:false});
}
