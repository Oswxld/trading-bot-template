// A separate legacy Options session. Never use a new-platform OTP socket or
// implicitly reuse its OAuth token. Only the documented copy management calls
// are available through this transport.
const commands=new Set(['authorize','get_settings','set_settings','copytrading_list','copytrading_statistics','copy_start','copy_stop']);
const mutations=new Set(['set_settings','copy_start','copy_stop']);
export const nativeError=code=>Object.assign(new Error(code),{code});
const knownErrors=new Map([
 ['InvalidToken','LEGACY_TOKEN_REJECTED'],['AuthorizationRequired','LEGACY_TOKEN_REJECTED'],
 ['PermissionDenied','LEGACY_SCOPE_REQUIRED'],['InvalidScope','LEGACY_SCOPE_REQUIRED'],
 ['AllowCopiersError','LEGACY_ROLE_CONFLICT'],['CopyTradingWrongCurrency','LEGACY_CURRENCY_MISMATCH'],
 ['InvalidStakeLimit','LEGACY_INVALID_STAKE_LIMIT'],['InvalidTradeType','LEGACY_INVALID_TRADE_TYPE']
]);
export const validLegacyToken=t=>typeof t==='string'&&/^[\w-]{1,128}$/.test(t)&&t!=='MULTI';
export const validLegacyMasterToken=t=>typeof t==='string'&&/^[\w-]{15,32}$/.test(t);
export const validLegacyLoginid=id=>typeof id==='string'&&/^[A-Za-z]+[0-9]+$/.test(id)&&id.length<=64;

export async function withLegacyCopySession({appId,token,socketFactory=url=>new WebSocket(url),signal,timeoutMs=8000},run){
 if(!/^\d{1,16}$/.test(appId??'')||!validLegacyToken(token)||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)
  throw nativeError('LEGACY_BAD_REQUEST');
 if(signal?.aborted)throw nativeError('LEGACY_CONNECTION_UNAVAILABLE');
 let socket;
 try{socket=socketFactory('wss://ws.derivws.com/websockets/v3?app_id='+appId);}catch{throw nativeError('LEGACY_CONNECTION_UNAVAILABLE');}
 let nextId=0;
 // At most one outstanding command; no replay or reconnect on a failed change.
 function exchange(command,payload){
  const opening=command===null,write=mutations.has(command),req_id=++nextId;
  return new Promise((resolve,reject)=>{
   let timer,done=false,attempted=false;
   const finish=(error,value)=>{
    if(done)return;done=true;clearTimeout(timer);
    socket.removeEventListener('open',onOpen);socket.removeEventListener('message',onMessage);
    socket.removeEventListener('close',onFailure);socket.removeEventListener('error',onFailure);
    signal?.removeEventListener('abort',onFailure);
    error?reject(error):resolve(value);
   };
   const onFailure=()=>finish(nativeError(write&&attempted?'LEGACY_CHANGE_UNCONFIRMED':'LEGACY_CONNECTION_UNAVAILABLE'));
   const onOpen=()=>{if(opening)finish(null,true);};
   const onMessage=event=>{
    if(opening||typeof event.data!=='string'||event.data.length>1048576)return;
    let m;try{m=JSON.parse(event.data);}catch{return;}
    if(m?.req_id!==req_id)return;
    if(m.error){
     const code=knownErrors.get(m.error.code)??'LEGACY_REQUEST_REJECTED';
     return finish(nativeError(code));
    }
    if(m.msg_type!==command||!Object.hasOwn(m,command))return finish(nativeError(write?'LEGACY_CHANGE_UNCONFIRMED':'LEGACY_RESPONSE_INVALID'));
    finish(null,m[command]);
   };
   socket.addEventListener('open',onOpen);socket.addEventListener('message',onMessage);
   socket.addEventListener('close',onFailure);socket.addEventListener('error',onFailure);
   signal?.addEventListener('abort',onFailure,{once:true});
   timer=setTimeout(onFailure,timeoutMs);
   if(signal?.aborted)return onFailure();
   if(opening){if(socket.readyState===1)onOpen();else if(socket.readyState>=2)onFailure();return;}
   if(socket.readyState!==1)return onFailure();
   try{attempted=true;socket.send(JSON.stringify({...payload,req_id}));}catch{onFailure();}
  });
 }
 try{
  await exchange(null);
  const auth=await exchange('authorize',{authorize:token});
  if(!validLegacyLoginid(auth?.loginid)||![0,1].includes(auth.is_virtual)||typeof auth.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(auth.currency)||
   !Array.isArray(auth.scopes)||!auth.scopes.every(s=>typeof s==='string'))throw nativeError('LEGACY_ACCOUNT_UNVERIFIED');
  const account=Object.freeze({accountId:auth.loginid,accountType:auth.is_virtual===1?'demo':'real',currency:auth.currency,scopes:Object.freeze([...auth.scopes])});
  // Exclude wallet/non-trading account authorizations whenever the broker
  // identifies the selected account in account_list.
  const row=Array.isArray(auth.account_list)?auth.account_list.find(a=>a?.loginid===auth.loginid):null;
  if(row?.is_disabled===1||row?.account_category==='wallet')throw nativeError('LEGACY_ACCOUNT_UNVERIFIED');
  let busy=false;
  const request=async payload=>{
   const keys=Object.keys(payload).filter(k=>commands.has(k));
   if(keys.length!==1||keys[0]==='authorize'||Object.hasOwn(payload,'req_id')||busy)throw nativeError('LEGACY_BAD_REQUEST');
   busy=true;try{return await exchange(keys[0],payload);}finally{busy=false;}
  };
  return await run({account,request});
 }finally{try{socket.close();}catch{}}
}
