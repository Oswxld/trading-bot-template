// Broker-backed, explicitly armed one-copy demo pilot. No paper execution,
// no real account route, no use of pending follower enrollment consent.
import {createHash} from 'node:crypto';
import {masterConfig,validAccountId} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {getSocketUrl,verifyMasterPurchase} from './verify-master-purchase.mjs';
import {verifyFollowerContract} from './verify-follower-contract.mjs';
import {confirmedPurchaseHint} from '../../src/services/copy-trading-events.mjs';

const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const APP=/^[A-Za-z0-9_-]{1,128}$/;
const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const BARRIERS=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const result=(state,details={})=>Object.freeze({state,accountType:'demo',retryAllowed:false,...details});
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function claimId(master,accountId,runId){
 const h=hash(['demo-copy-pilot-one-shot-v1',master,accountId,runId]);
 return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);
}
function pilotConfig(env){
 const master=masterConfig(env),accountId=env.COPY_TRADING_DEMO_PILOT_FOLLOWER_ACCOUNT?.trim();
 const pat=env.COPY_TRADING_DEMO_PILOT_FOLLOWER_PAT,appId=env.COPY_TRADING_PAT_APP_ID?.trim();
 const runId=env.COPY_TRADING_DEMO_PILOT_RUN_ID;
 const stakeText=env.COPY_TRADING_DEMO_PILOT_STAKE_MINOR,stakeMinor=Number(stakeText);
 // Explicit configuration is exclusive to operator-owned or independently
 // consenting demo test accounts. Never activate an existing paper enrollment.
 if(env.COPY_TRADING_DEMO_PILOT_ENABLED!=='true'||!master||!validAccountId(accountId)||
 Object.values(master).some(id=>id.toUpperCase()===accountId.toUpperCase())||!TOKEN.test(pat??'')||
 !APP.test(appId??'')||!UUID.test(runId??'')||!/^\d{1,3}$/.test(stakeText??'')||
 !Number.isInteger(stakeMinor)||stakeMinor<1||stakeMinor>100)return null;
 return {master:master.demo,accountId,pat,appId,runId,stakeMinor};
}

function directRequest(terms,stakeMinor){
 if(!terms||!TYPES.has(terms.contractType)||typeof terms.market!=='string'||!/^\w{2,30}$/.test(terms.market)||
 terms.basis!=='stake'||terms.durationUnit!=='t'||!Number.isInteger(terms.duration)||terms.duration<1||terms.duration>10||
 (BARRIERS.has(terms.contractType)?typeof terms.barrier!=='string'||! /^[0-9]$/.test(terms.barrier)||
 (terms.contractType==='DIGITOVER'&&terms.barrier==='9')||(terms.contractType==='DIGITUNDER'&&terms.barrier==='0'):terms.barrier!=null))return null;
 const amount=stakeMinor/100;
 return Object.freeze({buy:'1',price:amount,req_id:2,parameters:Object.freeze({amount,basis:'stake',currency:'USD',contract_type:terms.contractType,
 underlying_symbol:terms.market,duration:terms.duration,duration_unit:'t',...(BARRIERS.has(terms.contractType)?{barrier:terms.barrier}:{})})});
}

// Only the authenticated, server-owned master transport may call this.
// The browser cannot submit a master receipt or follower credential here.
export async function executeDemoCopyPilot({receipt,masterAccessToken,claimMasterOrder,current=()=>true},{
 env=process.env,fetcher=fetch,socketFactory=url=>new WebSocket(url),clock=Date.now,timeoutMs=8000
}={}){
 const config=pilotConfig(env);
 if(!config)return result('not_configured');
 if(typeof claimMasterOrder!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)return result('not_configured');
 const h=receipt?.hint,p=h?.parameters;
 const request=directRequest(p,config.stakeMinor);
 if(receipt?.kind!=='server.transport.correlated_purchase'||receipt.transportCorrelated!==true||receipt.accountType!=='demo'||
 !h?.metadataComplete||h.accountId!==config.master||h.currency!=='USD'||!request||!Number.isFinite(h.buyPrice)||h.buyPrice<=0||p.amount!==h.buyPrice||
 !Number.isSafeInteger(receipt.sentAt)||!Number.isSafeInteger(receipt.observedAt)||receipt.observedAt<receipt.sentAt||
 receipt.observedAt-receipt.sentAt>10000||!TOKEN.test(masterAccessToken??'')||config.pat===masterAccessToken)
 return result('master_unverified');
 const fresh=()=>{try{const now=clock();return current()&&env.COPY_TRADING_DEMO_PILOT_ENABLED==='true'&&Number.isSafeInteger(now)&&now>=receipt.observedAt&&now-receipt.observedAt<=20000;}catch{return false;}};
 if(!fresh())return result('stale');
 let master;
 try{
  master=await verifyMasterPurchase({accountId:config.master,accessToken:masterAccessToken,hint:h},{env,fetcher,socketFactory,clock});
  if(master.accountType!=='demo'||master.accountId!==config.master||master.currency!=='USD'||master.brokerContractVerified!==true||
    master.purchaseTime*1000<receipt.sentAt-2000||master.purchaseTime*1000>receipt.observedAt+2000)return result('master_unverified');
 }catch{return result('master_unverified');}
 const verified={masterVerified:true};
 // PATs require the application header for both account list and OTP.
 // Restrict forwarding to these broker endpoints and disable redirects.
 const patFetch=(url,opts)=>{
  const u=new URL(url);
  if(u.origin!=='https://api.derivws.com'||!['/trading/v1/options/accounts','/trading/v1/options/accounts/'+encodeURIComponent(config.accountId)+'/otp'].includes(u.pathname)||u.search||u.hash)throw Error('PILOT_BROKER_URL_INVALID');
  return fetcher(url,{...opts,redirect:'error',headers:{...opts.headers,'Deriv-App-ID':config.appId}});
 };
 const accountId=config.accountId,stakeMinor=config.stakeMinor;
 // Reuse the existing append-only atomic operation claim. A separate,
 // domain-separated ID permits only one follower buy attempt per run ID,
 // regardless of how many master buys occur or how many instances race.
 const operationId=claimId(config.master,accountId,config.runId);
 const fingerprint=hash(['demo-copy-pilot-v1',config.master,accountId,config.runId,master.contractId,master.transactionId,request]);
 let url;
 try{
  if(!fresh())return result('stale',verified);
  const owned=await verifyFollowerAccountOwnership({accountId,accountType:'demo',accessToken:config.pat},{fetcher:patFetch,requireCurrency:true});
  if(owned.currency!=='USD')return result('follower_unverified',verified);
  if(!fresh())return result('stale',verified);
  url=await getSocketUrl(accountId,config.pat,'demo',patFetch);
 }catch{return result('follower_unverified',verified);}
 if(!fresh())return result('stale',verified);
 const outcome=await new Promise(resolve=>{
  let socket,timer,done=false,stage='connecting',sentAt=null;
  const finish=(state,extra={})=>{
   if(done)return;done=true;clearTimeout(timer);
   if(socket){
    for(const [n,f] of [['open',open],['message',message],['close',error],['error',error]])try{socket.removeEventListener(n,f);}catch{}
    try{socket.close();}catch{}
   }
   resolve(result(state,{...verified,...extra}));
  };
  const error=()=>finish(stage==='buy'?'outcome_unknown':stage==='claiming'?'claim_unknown':'connection_unavailable');
  const open=()=>{
   if(done||stage!=='connecting')return;
   if(!fresh())return finish('stale');
   stage='balance';
   try{socket.send(JSON.stringify({balance:1,req_id:1}));}catch{error();}
  };
  const claimAndBuy=async()=>{
   stage='claiming';
   try{
    const claim=await claimMasterOrder({operationId,accountId:config.master,accountType:'demo',fingerprint,stakeMinor,currency:'USD'});
    if(done)return;
    if(claim?.state!=='claimed'||claim.operationId!==operationId||claim.accountId!==config.master||claim.fingerprint!==fingerprint)return finish('already_claimed');
    if(!fresh())return finish('stale');
    sentAt=clock();stage='buy';socket.send(JSON.stringify(request));
   }catch{error();}
  };
  const message=event=>{
   if(done||typeof event.data!=='string'||event.data.length>131072)return;
   let m;try{m=JSON.parse(event.data);}catch{return;}
   if(stage==='balance'&&m.req_id===1){
    const b=m.balance;
    if(m.error||m.msg_type!=='balance'||b?.loginid!==accountId||b.currency!=='USD'||typeof b.balance!=='number'||!Number.isFinite(b.balance)||b.balance<request.price||!fresh())return finish('follower_balance_unverified');
    void claimAndBuy();return;
   }
   if(stage!=='buy'||m.req_id!==2)return;
   if(m.msg_type!=='buy'&&!m.error)return;
   const reply=confirmedPurchaseHint(m,{accountId,currency:'USD',simulated:false},clock());
   const params=m.echo_req?.parameters;
   const expected=request.parameters;
   if(!reply?.metadataComplete||!reply.transactionId||reply.buyPrice!==request.price||m.echo_req?.buy!=='1'||
    m.echo_req?.price!==request.price||m.echo_req?.req_id!==2||!params||
    Object.keys(params).length!==Object.keys(expected).length||!Object.keys(expected).every(k=>params[k]===expected[k]))
    return finish('outcome_unknown');
   const receivedAt=clock();
   if(!Number.isSafeInteger(receivedAt)||receivedAt<sentAt||receivedAt-sentAt>10000)return finish('outcome_unknown');
   finish('purchase_correlated',{contractId:reply.contractId,transactionId:reply.transactionId,earliestPurchase:Math.floor(sentAt/1000)-2,latestPurchase:Math.floor(receivedAt/1000)+2,stakeMinor});
  };
  try{socket=socketFactory(url);timer=setTimeout(error,timeoutMs);
   for(const [n,f] of [['open',open],['message',message],['close',error],['error',error]])socket.addEventListener(n,f);
  }catch{error();}
 });
 if(outcome.state!=='purchase_correlated')return outcome;
 // Correlated buy is not a win/loss. Confirm the actual follower contract
 // independently, even if the master presses Stop after the order is sent.
 const reference={accountId,accountType:'demo',currency:'USD',contractId:outcome.contractId,transactionId:outcome.transactionId,
  stakeMinor,contractType:p.contractType,market:p.market,barrier:p.barrier??null,earliestPurchase:outcome.earliestPurchase,latestPurchase:Math.min(outcome.latestPurchase,Math.floor(clock()/1000)+2)};
 const details={...verified,contractId:outcome.contractId,transactionId:outcome.transactionId,stakeMinor,currency:'USD'};
 try{
  const c=await verifyFollowerContract({accountId,accountType:'demo',accessToken:config.pat,reference},{env,fetcher:patFetch,socketFactory,clock});
  return result(c.state==='open'||c.state==='settled'?'copied_verified':'copy_reconciliation_required',{
   ...details,brokerContractVerified:c.brokerContractVerified===true,settlementVerified:c.settlementVerified===true,
   ...(c.settlementVerified?{profitMinor:c.profitMinor}:{})});
 }catch{return result('copy_reconciliation_required',{...details,brokerContractVerified:false,settlementVerified:false});}
}
