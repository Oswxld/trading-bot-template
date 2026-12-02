// Synthetic lifecycle rehearsal only. No OAuth network calls, live credentials,
// user accounts, production routes, or environment secrets.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const fixture=/^fixture:[A-Za-z0-9_-]{1,64}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const err=code=>Object.assign(new Error(code),{code});
const phases=['pending','exchange','session','locked'];
// The payload is deliberately a constant QA marker, not a credential input.
const marker='SYNTHETIC-QA-NOT-A-BROKER-CREDENTIAL';
export function createFixtureEnvelope({key,namespace}){
 if(!Buffer.isBuffer(key)||key.length!==32||!uuid.test(namespace??''))throw err('QA_ENVELOPE_CONFIG_INVALID');
 const secret=Buffer.from(key);
 function context(binding,revision,phase){
  if(!fixture.test(binding??'')||!uuid.test(revision??'')||!phases.includes(phase))throw err('QA_CONTEXT_INVALID');
  return Buffer.from(JSON.stringify(['qa-v1',namespace,binding,revision,phase]));
 }
 return Object.freeze({
  seal(binding,revision,phase){
   const aad=context(binding,revision,phase),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv);
   cipher.setAAD(aad);const body=Buffer.concat([cipher.update(marker,'utf8'),cipher.final()]);
   return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url');
  },
  verify(binding,revision,phase,envelope){
   const aad=context(binding,revision,phase);
   if(typeof envelope!=='string'||envelope.length>256||!/^[A-Za-z0-9_-]+$/.test(envelope))return false;
   try{const raw=Buffer.from(envelope,'base64url');if(raw.length!==28+Buffer.byteLength(marker))return false;
    const d=createDecipheriv('aes-256-gcm',secret,raw.subarray(0,12));d.setAAD(aad);d.setAuthTag(raw.subarray(12,28));
    return Buffer.concat([d.update(raw.subarray(28)),d.final()]).toString('utf8')===marker;
   }catch{return false;}
  }
 });
}
// A separately authenticated QA operator must be supplied by the harness.
// The metadata adapter may be shared across workers. No credential persistence
// is attempted; the envelope is a synthetic proof used to exercise the boundary.
export function createFixtureLifecycle({store,envelope,authenticate,clock=Date.now}){
 if(!store||!envelope||typeof authenticate!=='function')throw err('QA_SERVICE_CONFIG_INVALID');
 async function bindingFor(context){
  const operator=await authenticate(context);
  if(operator?.authenticated!==true||operator?.purpose!=='synthetic-qa'||!fixture.test(operator.binding??''))throw err('QA_UNAUTHORIZED');
  return operator.binding;
 }
 async function current(binding,revision,phase){
  const row=await store.get(binding);
  if(!row||row.revision!==revision||row.phase!==phase||Date.parse(row.expiresAt)<=clock())throw err('QA_SESSION_STALE');
  return row;
 }
 async function move(binding,revision,from,to,proof){
  await current(binding,revision,from);
  if(!envelope.verify(binding,revision,from,proof))throw err('QA_PROOF_INVALID');
  const next=await store.transition(binding,revision,to);
  if(!next)throw err('QA_SESSION_STALE');
  return {revision:next,phase:to,proof:envelope.seal(binding,next,to)};
 }
 return Object.freeze({
  async begin(context,consent){
   const binding=await bindingFor(context);
   if(consent!==true)throw err('QA_CONSENT_REQUIRED');
   const revision=await store.start(binding,60);
   return {revision,phase:'pending',proof:envelope.seal(binding,revision,'pending')};
  },
  async exchange(context,revision,proof){return move(await bindingFor(context),revision,'pending','exchange',proof);},
  async establish(context,revision,proof){return move(await bindingFor(context),revision,'exchange','session',proof);},
  async lock(context,revision,proof){return move(await bindingFor(context),revision,'session','locked',proof);},
  async unlock(context,revision,proof){return move(await bindingFor(context),revision,'locked','session',proof);},
  async logout(context,revision,proof){
   const binding=await bindingFor(context);
   await current(binding,revision,'session');
   if(!envelope.verify(binding,revision,'session',proof))throw err('QA_PROOF_INVALID');
   if(!await store.remove(binding,revision))throw err('QA_SESSION_STALE');
   return {success:true};
  }
 });
}
