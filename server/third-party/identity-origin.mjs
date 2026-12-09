// The canonical signing origin is derived from the registered OAuth callback.
// Browser aliases are explicit, limited to the same verified Apex Wealth site.
export function configuredIdentityOrigin(env=process.env){
 try{
  const u=new URL(env.OAUTH_REDIRECT_URI?.trim());
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;
  return u.origin;
 }catch{return null;}
}

// Require the request URL and browser Origin to agree. No wildcard or
// forwarded-host trust. Keep canonical receipts and upstream signatures intact.
export function isApprovedIdentityRequest(request,env=process.env){
 const canonical=configuredIdentityOrigin(env);
 if(!canonical)return false;
 try{
  const actual=new URL(request.url).origin;
  if(request.headers.get('origin')!==actual)return false;
  if(actual===canonical)return true;
  const apex='https://apexwealth.site',www='https://www.apexwealth.site';
  return (canonical===apex&&actual===www)||(canonical===www&&actual===apex);
 }catch{return false;}
}
