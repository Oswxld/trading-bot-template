// Server-only encrypted credential envelope. No browser exports, storage
// connector, network I/O or execution authorization. Callers must establish
// fresh account ownership and consent before accepting an enrollment.
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {configuredIdentityOrigin} from '../third-party/identity-origin.mjs';
import {validAccountId} from './master-identity.mjs';
import {followerConfig,COPY_CONSENT_VERSION} from './follower-authorization.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const APP=/^[A-Za-z0-9_-]{1,128}$/;
const CURRENCY=/^[A-Z0-9]{2,12}$/;
const VERSION=1;
const ALGORITHM='aes-256-gcm';
const encode=buffer=>buffer.toString('base64url');
function decode(value,min,max){
 if(typeof value!=='string'||value.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(value))throw fail('CREDENTIAL_ENVELOPE_INVALID');
 const bytes=Buffer.from(value,'base64url');
 if(bytes.length<min||bytes.length>max||encode(bytes)!==value)throw fail('CREDENTIAL_ENVELOPE_INVALID');
 return bytes;
}
function vaultConfig(env){
 const config=followerConfig(env),origin=configuredIdentityOrigin(env),oauthAppId=env.CLIENT_ID?.trim();
 const raw=env.COPY_TRADING_CREDENTIAL_KEY;
 if(!config||!origin||!APP.test(oauthAppId??'')||typeof raw!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(raw))throw fail('CREDENTIAL_VAULT_DISABLED');
 const key=Buffer.from(raw,'base64');
 if(key.length!==32||key.toString('base64')!==raw)throw fail('CREDENTIAL_VAULT_DISABLED');
 return {...config,origin,oauthAppId,key,keyId:createHash('sha256').update(key).digest('hex').slice(0,32)};
}
function associatedData(config,binding){
 // All fields are derived or validated server-side. Record-specific AAD
 // prevents swapping ciphertext between tenants, accounts, modes, masters,
 // consent versions, and credential revisions.
 if(!binding||!UUID.test(binding.recordId??'')||!validAccountId(binding.accountId)||
    !['real','demo'].includes(binding.accountType)||!validAccountId(config.masters[binding.accountType])||!CURRENCY.test(binding.currency??'')||
    binding.consentVersion!==COPY_CONSENT_VERSION||
    !Number.isSafeInteger(binding.revision)||binding.revision<1||
    Object.values(config.masters).some(id=>id.toUpperCase()===binding.accountId.toUpperCase()))throw fail('CREDENTIAL_BINDING_INVALID');
 return Buffer.from(JSON.stringify(['copy-trading:follower-pat',VERSION,config.keyId,config.origin,config.oauthAppId,config.appId,
  config.masters[binding.accountType],binding.accountId,binding.accountType,binding.currency,binding.recordId,binding.revision,binding.consentVersion]),'utf8');
}
export function credentialVaultReady(env=process.env){
 try{const config=vaultConfig(env);config.key.fill(0);return true;}catch{return false;}
}
export function sealFollowerCredential(pat,binding,{env=process.env}={}){
 const config=vaultConfig(env);
 let plaintext;
 try{
  const aad=associatedData(config,binding);
  if(typeof pat!=='string'||!TOKEN.test(pat))throw fail('FOLLOWER_CREDENTIAL_REJECTED');
  plaintext=Buffer.from(pat,'utf8');
  const iv=randomBytes(12);
  const cipher=createCipheriv(ALGORITHM,config.key,iv,{authTagLength:16});
  cipher.setAAD(aad);
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return Object.freeze({version:VERSION,keyId:config.keyId,iv:encode(iv),ciphertext:encode(ciphertext),tag:encode(cipher.getAuthTag())});
 }finally{plaintext?.fill(0);config.key.fill(0);}
}
export function openFollowerCredential(envelope,binding,{env=process.env}={}){
 const config=vaultConfig(env);
 let first,last,plaintext;
 try{
  const aad=associatedData(config,binding);
  if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Object.keys(envelope).length!==5||
     !['version','keyId','iv','ciphertext','tag'].every(k=>Object.hasOwn(envelope,k))||envelope.version!==VERSION||envelope.keyId!==config.keyId)throw fail('CREDENTIAL_ENVELOPE_INVALID');
  const iv=decode(envelope.iv,12,12),ciphertext=decode(envelope.ciphertext,1,8192),tag=decode(envelope.tag,16,16);
  const decipher=createDecipheriv(ALGORITHM,config.key,iv,{authTagLength:16});
  decipher.setAAD(aad);decipher.setAuthTag(tag);
  try{first=decipher.update(ciphertext);last=decipher.final();plaintext=Buffer.concat([first,last]);}
  catch{throw fail('CREDENTIAL_ENVELOPE_INVALID');}
  const pat=plaintext.toString('utf8');
  if(!TOKEN.test(pat))throw fail('CREDENTIAL_ENVELOPE_INVALID');
  // Never send this value to a browser, log it or include it in a report.
  return pat;
 }finally{first?.fill(0);last?.fill(0);plaintext?.fill(0);config.key.fill(0);}
}
