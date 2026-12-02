// QA-only PostgreSQL lifecycle adapter. No credentials, OAuth tokens, account IDs,
// or production session data are accepted or returned. No database connection is created.
import {createHash} from 'node:crypto';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIXTURE=/^fixture:[A-Za-z0-9_-]{1,64}$/;
const phases=new Set(['pending','exchange','session','locked']);
const err=code=>Object.assign(new Error(code),{code});
const statements=Object.freeze({
 start:'select identity_pilot_private.start_fixture($1::uuid,$2::text,$3::integer) as revision',
 get:'select revision,phase,created_at,updated_at,expires_at from identity_pilot_private.get_fixture($1::uuid,$2::text)',
 transition:'select identity_pilot_private.transition_fixture($1::uuid,$2::text,$3::uuid,$4::text) as revision',
 remove:'select identity_pilot_private.remove_fixture($1::uuid,$2::text,$3::uuid) as removed'
});
export function createPostgresFixtureStore({query,fixtureSiteId}){
 if(typeof query!=='function'||typeof fixtureSiteId!=='string'||!UUID.test(fixtureSiteId))throw err('QA_STORE_CONFIG_INVALID');
 function hash(binding){
  if(typeof binding!=='string'||!FIXTURE.test(binding))throw err('QA_FIXTURE_REQUIRED');
  return createHash('sha256').update('qa-fixture-v1:'+fixtureSiteId+':'+binding).digest('hex');
 }
 async function run(name,binding,rest=[]){
  const values=[fixtureSiteId,hash(binding),...rest];
  let result;
  try{result=await query(statements[name],values);}catch{throw err('QA_STORE_UNAVAILABLE');}
  if(!Array.isArray(result?.rows)||result.rows.length>1)throw err('QA_STORE_RESPONSE_INVALID');
  return result.rows[0]??null;
 }
 function revision(value,nullable=false){
  if(nullable&&value===null)return null;
  if(typeof value!=='string'||!UUID.test(value))throw err('QA_REVISION_INVALID');
  return value;
 }
 function timestamp(value){
  if(!(value instanceof Date)&&typeof value!=='string')throw err('QA_STORE_RESPONSE_INVALID');
  const ms=new Date(value).getTime();if(!Number.isFinite(ms))throw err('QA_STORE_RESPONSE_INVALID');
  return new Date(ms).toISOString();
 }
 return Object.freeze({
  async start(binding,ttl=60){
   if(!Number.isInteger(ttl)||ttl<1||ttl>300)throw err('QA_TTL_INVALID');
   return revision((await run('start',binding,[ttl]))?.revision);
  },
  async get(binding){
   const row=await run('get',binding);
   if(row===null)return null;
   if(!phases.has(row.phase))throw err('QA_STORE_RESPONSE_INVALID');
   return {revision:revision(row.revision),phase:row.phase,createdAt:timestamp(row.created_at),updatedAt:timestamp(row.updated_at),expiresAt:timestamp(row.expires_at)};
  },
  async transition(binding,expected,nextPhase){
   if(!phases.has(nextPhase))throw err('QA_PHASE_INVALID');
   return revision((await run('transition',binding,[revision(expected),nextPhase]))?.revision,true);
  },
  async remove(binding,expected){
   const result=await run('remove',binding,[revision(expected)]);
   if(typeof result?.removed!=='boolean')throw err('QA_STORE_RESPONSE_INVALID');
   return result.removed;
  }
 });
}
