// The only trusted origin is derived from the deployment's registered OAuth
// callback. Never infer a trusted origin from a browser or forwarded header.
export function configuredIdentityOrigin(env=process.env){
 try{
  const u=new URL(env.OAUTH_REDIRECT_URI?.trim());
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;
  return u.origin;
 }catch{return null;}
}
