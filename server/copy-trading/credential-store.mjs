// Server-only storage adapter. The caller supplies a parameterized PostgreSQL
// query function using a dedicated site login, never a browser or service key.
// A successful enrollment remains pending; no activation or trade permissions.
import {randomUUID} from 'node:crypto';
import {followerConfig,verifyFollowerAuthorization} from './follower-authorization.mjs';
import {credentialVaultReady,sealFollowerCredential} from './credential-vault.mjs';
const fail=code=>Object.assign(new Error(code),{code});
// Bind the serialized envelope as text, then parse JSON in PostgreSQL.
// An inferred jsonb parameter in Postgres.js may serialize a string again.
export const PENDING_ENROLLMENT_INSERT=`insert into copy_trading_private.follower_credentials
 (record_id, account_id, account_type, currency, master_account_id, consent_version, credential_revision, credential_envelope)
 values ($1::uuid,$2,$3,$4,$5,$6,$7,$8::text::jsonb)
 returning record_id, account_id, account_type, currency, consent_version, consent_at, state, execution_enabled`;
export async function enrollPendingFollower(args,{env=process.env,fetcher=fetch,query,uuid=randomUUID}={}){
 const config=followerConfig(env);
 if(!config||!credentialVaultReady(env)||typeof query!=='function')throw fail('CREDENTIAL_STORE_DISABLED');
 const verified=await verifyFollowerAuthorization(args,{env,fetcher});
 const binding={recordId:uuid(),accountId:verified.accountId,accountType:verified.accountType,currency:verified.currency,consentVersion:verified.consentVersion,revision:1};
 const envelope=sealFollowerCredential(args.pat,binding,{env});
 let result;
 try{
  result=await query(PENDING_ENROLLMENT_INSERT,[binding.recordId,binding.accountId,binding.accountType,binding.currency,config.masters[binding.accountType],binding.consentVersion,binding.revision,JSON.stringify(envelope)]);
 }catch(e){
  // No raw database error or credential data leaves this boundary.
  throw fail(e?.code==='23505'?'FOLLOWER_ENROLLMENT_EXISTS':'CREDENTIAL_STORE_UNAVAILABLE');
 }
 const rows=result?.rows,row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||row.record_id!==binding.recordId||
    row.account_id!==binding.accountId||row.account_type!==binding.accountType||
    row.currency!==binding.currency||row.consent_version!==binding.consentVersion||
    row.state!=='pending'||row.execution_enabled!==false||!Number.isFinite(Date.parse(row.consent_at)))throw fail('ENROLLMENT_OUTCOME_UNKNOWN');
 return Object.freeze({recordId:row.record_id,accountId:row.account_id,accountType:row.account_type,currency:row.currency,consentVersion:row.consent_version,consentAt:new Date(row.consent_at).toISOString(),state:'pending',credentialStored:true,executionAuthorized:false});
}
