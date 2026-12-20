// Local pending enrollment revocation. Does not revoke the token at Deriv.
// No active trading is possible in this schema. Future execution must check
// revocation transactionally and never dispatch from stale credentials.
import {validAccountId} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fail=code=>Object.assign(new Error(code),{code});
export const PENDING_ENROLLMENT_REVOKE=`update copy_trading_private.follower_credentials
 set credential_envelope=null,state='revoked',revoked_at=statement_timestamp()
 where record_id=$1::uuid and account_id=$2 and account_type=$3 and state='pending' and not execution_enabled
 returning record_id,account_id,account_type,state,revoked_at,execution_enabled,(credential_envelope is null) as credential_removed`;
export async function revokePendingFollower({accountId,accountType,recordId,accessToken},{query,fetcher=fetch}={}){
 if(typeof query!=='function')throw fail('CREDENTIAL_STORE_DISABLED');
 if(!validAccountId(accountId)||!['real','demo'].includes(accountType)||typeof recordId!=='string'||!UUID.test(recordId))throw fail('BAD_REQUEST');
 await verifyFollowerAccountOwnership({accountId,accountType,accessToken},{fetcher});
 let result;
 try{result=await query(PENDING_ENROLLMENT_REVOKE,[recordId,accountId,accountType]);}
 catch{throw fail('REVOCATION_OUTCOME_UNKNOWN');}
 const rows=result?.rows;
 if(Array.isArray(rows)&&rows.length===0)return Object.freeze({recordId,accountId,accountType,state:'not_pending',executionAuthorized:false});
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||row.record_id!==recordId||row.account_id!==accountId||row.account_type!==accountType||
    row.state!=='revoked'||row.execution_enabled!==false||row.credential_removed!==true||!Number.isFinite(Date.parse(row.revoked_at)))throw fail('REVOCATION_OUTCOME_UNKNOWN');
 return Object.freeze({recordId,accountId,accountType,state:'revoked',revokedAt:new Date(row.revoked_at).toISOString(),credentialStored:false,brokerTokenRevoked:false,executionAuthorized:false});
}
