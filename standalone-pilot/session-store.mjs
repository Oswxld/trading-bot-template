// Local, encrypted persistence for a dedicated standalone QA host.
// Not suitable for Vercel's ephemeral filesystem or the existing trading app.
import {DatabaseSync} from 'node:sqlite';
import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {lstatSync,openSync,closeSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
const opaque=/^[A-Za-z0-9_-]{43}$/;
const phases=new Set(['pending','exchange','session','locked']);
const error=code=>Object.assign(new Error(code),{code});
export function createEncryptedPilotStore({path,key,clock=Date.now}){
 if(typeof path!=='string'||!isAbsolute(path)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw error('PILOT_STORAGE_NOT_CONFIGURED');
 const dir=lstatSync(dirname(path));
 if(!dir.isDirectory()||dir.isSymbolicLink()||(dir.mode&0o077)!==0)throw error('PILOT_STORAGE_NOT_CONFIGURED');
 try{closeSync(openSync(path,'wx',0o600));}catch(e){if(e.code!=='EEXIST')throw e;}
 const info=lstatSync(path);
 if(!info.isFile()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.nlink!==1)throw error('PILOT_STORAGE_NOT_CONFIGURED');
 const secret=Buffer.from(key,'hex'), db=new DatabaseSync(path);
 db.exec('PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS pilot_sessions (binding TEXT PRIMARY KEY, revision TEXT NOT NULL, expires INTEGER NOT NULL, envelope TEXT NOT NULL) STRICT');
 const hash=b=>{if(!opaque.test(b??''))throw error('INVALID_OPERATOR_BINDING');return createHmac('sha256',secret).update('binding:'+b).digest('hex');};
 const aad=(id,rev,expires)=>Buffer.from(JSON.stringify(['pilot-v1',id,rev,expires]));
 function encode(id,value){
  if(!value||!phases.has(value.phase)||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=clock()||value.expiresAt>clock()+900000)throw error('INVALID_SESSION_RECORD');
  const revision=randomUUID(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv);
  cipher.setAAD(aad(id,revision,value.expiresAt));
  const bytes=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return {revision,expires:value.expiresAt,envelope:Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64url')};
 }
 function decode(id,row){
  const bytes=Buffer.from(row.envelope,'base64url'),decipher=createDecipheriv('aes-256-gcm',secret,bytes.subarray(0,12));
  decipher.setAAD(aad(id,row.revision,row.expires));decipher.setAuthTag(bytes.subarray(12,28));
  const value=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
  if(!phases.has(value.phase)||value.expiresAt!==row.expires)throw error('INVALID_SESSION_RECORD');
  return {revision:row.revision,value};
 }
 function sweep(){db.prepare('DELETE FROM pilot_sessions WHERE expires<=?').run(clock());}
 return Object.freeze({
  get(binding){const id=hash(binding);sweep();const row=db.prepare('SELECT revision,expires,envelope FROM pilot_sessions WHERE binding=?').get(id);return row?decode(id,row):null;},
  start(binding,value){
   const id=hash(binding),r=encode(id,value);
   db.exec('BEGIN IMMEDIATE');
   try{
    sweep();const count=db.prepare('SELECT count(*) AS n FROM pilot_sessions WHERE binding<>?').get(id).n;
    if(count>=128)throw error('PILOT_BUSY');
    db.prepare('INSERT INTO pilot_sessions VALUES (?,?,?,?) ON CONFLICT(binding) DO UPDATE SET revision=excluded.revision,expires=excluded.expires,envelope=excluded.envelope').run(id,r.revision,r.expires,r.envelope);
    db.exec('COMMIT');return r.revision;
   }catch(e){db.exec('ROLLBACK');throw e;}
  },
  replace(binding,revision,value){
   const id=hash(binding),r=encode(id,value);
   const result=db.prepare('UPDATE pilot_sessions SET revision=?,expires=?,envelope=? WHERE binding=? AND revision=? AND expires>?').run(r.revision,r.expires,r.envelope,id,revision,clock());
   return Number(result.changes)===1?r.revision:null;
  },
  remove(binding,revision){const id=hash(binding);if(revision===undefined)db.prepare('DELETE FROM pilot_sessions WHERE binding=?').run(id);else db.prepare('DELETE FROM pilot_sessions WHERE binding=? AND revision=?').run(id,revision);},
  sweep,close(){db.close();}
 });
}
