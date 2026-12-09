import {createHash,createHmac} from 'node:crypto';
import {configuredIdentityOrigin} from './identity-origin.mjs';
const digest=s=>createHash('sha256').update(s,'utf8').digest('hex');
// New website adapters use origin-bound tp-v3. An unconfigured direct
// server-side legacy integration may still use tp-v2 until migrated.
// Invalid configured origins are never downgraded to a legacy signature.
export function signSiteRequest(config,session,{path,body,issued,nonce,env=process.env}){
 const origin=configuredIdentityOrigin(env);
 if(!origin)throw Object.assign(new Error('IDENTITY_DISABLED'),{code:'IDENTITY_DISABLED'});
 const payload=JSON.stringify(['tp-v3','POST',path,config.clientId,config.appId,session.id,issued,nonce,digest(session.accessToken),digest(body),origin]);
 const signature=createHmac('sha256',Buffer.from(config.secret,'hex')).update(payload,'utf8').digest('hex');
 return {'x-client-signature':signature,'x-client-origin':origin,'x-client-signature-version':'3'};
}
