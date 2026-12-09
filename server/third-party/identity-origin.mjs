// The canonical signing origin is derived from the registered OAuth callback.
// The only alternate browser origin is the exact www/non-www counterpart.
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
  const host=new URL(canonical).hostname;
  // Do not derive aliases for IP addresses, localhost, or malformed hostnames.
  if(!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(host)||host.endsWith('.localhost'))return false;
  const alias=host.startsWith('www.')?host.slice(4):'www.'+host;
  return alias.includes('.')&&actual==='https://'+alias;
 }catch{return false;}
}
