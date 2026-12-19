// Read-only verification foundation. A browser hint is NOT evidence of
// website origin. Even a matched broker contract cannot authorize dispatch.
// No public endpoint, persistence, retries, or follower orders in this phase.
import {masterConfig,validAccountId,verifyCopyRole} from './master-identity.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const id=value=>{
 if(!['string','number'].includes(typeof value)||!/^\d{1,16}$/.test(String(value)))return null;
 return Number.isSafeInteger(Number(value))&&Number(value)>0?String(Number(value)):null;
};
const positive=value=>['string','number'].includes(typeof value)&&String(value).trim()!==''&&Number.isFinite(Number(value))&&Number(value)>0?Number(value):null;
const validCurrency=value=>typeof value==='string'&&/^[A-Z0-9]{2,12}$/.test(value);
const supported=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const REQUEST_ID=1;
const MAX_AGE_SECONDS=30;
function parseSocketUrl(value,type){
 let u;
 try{u=new URL(value);}catch{throw fail('BROKER_SOCKET_INVALID');}
 if(u.protocol!=='wss:'||u.hostname!=='api.derivws.com'||u.port||u.username||u.password||u.hash||
    u.pathname!=='/trading/v1/options/ws/'+type||[...u.searchParams.keys()].length!==1||
    !u.searchParams.get('otp')||u.searchParams.get('otp').length>4096)throw fail('BROKER_SOCKET_INVALID');
 return u.href;
}
export async function getSocketUrl(accountId,accessToken,accountType,fetcher){
 let response,data;
 try{
  response=await fetcher('https://api.derivws.com/trading/v1/options/accounts/'+encodeURIComponent(accountId)+'/otp',{
   method:'POST',headers:{Authorization:'Bearer '+accessToken,Accept:'application/json'},
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)
  });
  if(!response.ok)throw fail('BROKER_LOOKUP_UNAVAILABLE');
  data=await response.json();
 }catch{throw fail('BROKER_LOOKUP_UNAVAILABLE');}
 return parseSocketUrl(data?.data?.url,accountType);
}
export function readContractStatus(url,contractId,{socketFactory=url=>new WebSocket(url),timeoutMs=5000}={}){
 return new Promise((resolve,reject)=>{
  let socket,timer,done=false;
  const finish=(error,value)=>{
   if(done)return;
   done=true;clearTimeout(timer);
   if(socket){
    for(const [name,listener] of [['open',onOpen],['message',onMessage],['error',onError],['close',onError]])socket.removeEventListener(name,listener);
    try{socket.close();}catch{/* transport already closed */}
   }
   if(error)reject(error);else resolve(value);
  };
  const onError=()=>finish(fail('BROKER_LOOKUP_UNAVAILABLE'));
  const onOpen=()=>{
   try{socket.send(JSON.stringify({proposal_open_contract:1,contract_id:Number(contractId),req_id:REQUEST_ID}));}
   catch{onError();}
  };
  const onMessage=event=>{
   if(typeof event.data!=='string'||event.data.length>131072)return;
   try{
    const data=JSON.parse(event.data);
    if(data.req_id!==REQUEST_ID)return;
    if(data.error||data.msg_type!=='proposal_open_contract'||!data.proposal_open_contract){finish(fail('BROKER_CONTRACT_UNVERIFIED'));return;}
    finish(null,data.proposal_open_contract);
   }catch{/* ignore malformed unsolicited frames; deadline remains */}
  };
  try{
   socket=socketFactory(url);
   timer=setTimeout(onError,timeoutMs);
   for(const [name,listener] of [['open',onOpen],['message',onMessage],['error',onError],['close',onError]])socket.addEventListener(name,listener);
  }catch{onError();}
 });
}
export async function verifyMasterPurchase({accountId,accessToken,hint},{env=process.env,fetcher=fetch,socketFactory,clock=Date.now}={}){
 const config=masterConfig(env);
 if(!config)throw fail('COPY_TRADING_DISABLED');
 if(!validAccountId(accountId)||![config.real,config.demo].includes(accountId))throw fail('MASTER_REQUIRED');
 const contractId=id(hint?.contractId),transactionId=id(hint?.transactionId);
 const p=hint?.parameters;
 if(hint?.kind!=='website.purchase.confirmed_hint'||hint.accountId!==accountId||hint.metadataComplete!==true||
    !contractId||!transactionId||!validCurrency(hint.currency)||!positive(hint.buyPrice)||
    !p||!supported.has(p.contractType)||typeof p.market!=='string'||!/^[A-Za-z0-9_]{1,40}$/.test(p.market))throw fail('INVALID_PURCHASE_HINT');
 const role=await verifyCopyRole({accountId,accessToken},{env,fetcher});
 if(role.role!=='master')throw fail('MASTER_REQUIRED');
 const url=await getSocketUrl(accountId,accessToken,role.accountType,fetcher);
 const contract=await readContractStatus(url,contractId,{socketFactory});
 const purchaseTime=Number(contract.purchase_time);
 const age=Math.floor(clock()/1000)-purchaseTime;
 if(id(contract.contract_id)!==contractId||id(contract.transaction_ids?.buy)!==transactionId||
    contract.currency!==hint.currency||positive(contract.buy_price)!==positive(hint.buyPrice)||
    contract.contract_type!==p.contractType||contract.underlying_symbol!==p.market||
    !Number.isSafeInteger(purchaseTime)||purchaseTime<=0||age< -2||age>MAX_AGE_SECONDS||
    (p.barrier!=null&&String(contract.barrier)!==String(p.barrier)))throw fail('BROKER_CONTRACT_UNVERIFIED');
 // Do not propagate arbitrary browser fields as broker-verified. Duration,
 // basis, original request origin, consent, and durable dedupe still need
 // independent proof. A real contract can have originated on another site.
 return Object.freeze({accountId,accountType:role.accountType,contractId,transactionId,
  currency:contract.currency,buyPrice:positive(contract.buy_price),market:contract.underlying_symbol,
  contractType:contract.contract_type,purchaseTime,brokerContractVerified:true,
  websiteOriginVerified:false,fullParametersVerified:false,executionAuthorized:false});
}
