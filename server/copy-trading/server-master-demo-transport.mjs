import {defaultCopySocketFactory} from './copy-warm-sessions.mjs';
// Private server-owned transport. No browser entry point. No real accounts.
// Production wiring must provide a durable, atomic operation claim;
// this module is not itself an idempotency database.
import {createHash} from 'node:crypto';
import {masterConfig} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {getSocketUrl} from './verify-master-purchase.mjs';
import {createMasterTransportCorrelator} from './master-transport-correlation.mjs';
import {prepareMasterQuote} from './master-quote.mjs';
import {prepareMasterEntry,confirmedBuyPayout} from './master-entry.mjs';
import {createMasterPaperPipeline} from './master-paper-pipeline.mjs';
import {bulkCopySelected} from './copy-provider.mjs';
import {bulkMasterScope} from './bulk-master-context.mjs';
import {executeBulkCopyFromMaster} from './bulk-copy-dispatch.mjs';
import {executeDemoCopyFromMaster} from './demo-copy-dispatch.mjs';
import {executeDemoCopyPilot} from './demo-copy-pilot.mjs';
const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const BARRIERS=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const fail=code=>Object.assign(new Error(code),{code});
function buildRequest(a,currency){
 const t=a.terms,barrier=BARRIERS.has(t?.contractType);
 const keys=['contractType','market','duration',...(barrier?['barrier']:[])];
 if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).length!==keys.length||!keys.every(k=>Object.hasOwn(t,k))||
 !TYPES.has(t.contractType)||typeof t.market!=='string'||! /^\w{2,30}$/.test(t.market)||!Number.isSafeInteger(t.duration)||t.duration<1||t.duration>10||
 (barrier&&(typeof t.barrier!=='string'||! /^[0-9]$/.test(t.barrier)||(t.contractType==='DIGITOVER'&&t.barrier==='9')||(t.contractType==='DIGITUNDER'&&t.barrier==='0')))||
 !Number.isSafeInteger(a.stakeMinor)||a.stakeMinor<1||a.stakeMinor>100000000)throw fail('MASTER_ORDER_INVALID');
 const amount=a.stakeMinor/100;
 return Object.freeze({buy:'1',price:amount,req_id:2,parameters:Object.freeze({amount,basis:'stake',contract_type:t.contractType,currency,
 duration:t.duration,duration_unit:'t',underlying_symbol:t.market,...(barrier?{barrier:t.barrier}:{})})});
}
const summary=(state,extra={})=>Object.freeze({state,accountType:'demo',copyExecutionAuthorized:false,retryAllowed:false,...extra});
export async function executeServerMasterDemoOrder(a,{env=process.env,getAccessToken,claimMasterOrder,query,fetcher=fetch,socketFactory=defaultCopySocketFactory,clock=Date.now,timeoutMs=8000}={}){
 const config=masterConfig(env);
 const bulk=bulkCopySelected(env);
 const recurringEnabled=env.COPY_TRADING_DEMO_CONTROLS==='true'&&env.COPY_TRADING_DEMO_ORDER_DISPATCH==='true';
 if(env.COPY_TRADING_MASTER_DEMO_TRANSPORT!=='true'||!config||a?.accountId!==config.demo||a.accountType!=='demo'||
 a.simulated!==false||typeof a.operationId!=='string'||!UUID.test(a.operationId)||typeof getAccessToken!=='function'||
 typeof claimMasterOrder!=='function'||typeof query!=='function'||typeof socketFactory!=='function'||
 !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw fail('MASTER_DEMO_TRANSPORT_DISABLED');
 const accountId=a.accountId,operationId=a.operationId,expectedCurrency=a.expectedCurrency;
 let token;
 try{token=getAccessToken();}catch{throw fail('MASTER_SESSION_UNAVAILABLE');}
 if(typeof token!=='string'||!TOKEN.test(token))throw fail('MASTER_SESSION_UNAVAILABLE');
 // Validate and freeze caller terms before the first await.
 const supplied=buildRequest(a,'USD');
 if(a.quote!==undefined&&a.entry!==undefined)throw fail('MASTER_ENTRY_INVALID');
 const entry=a.entry===undefined?null:prepareMasterEntry(a.entry,supplied,clock);
 const quoteEvidence=a.quote===undefined?null:prepareMasterQuote(a.quote,supplied,clock).expected;
 if(quoteEvidence&&env.COPY_TRADING_ANALYSIS_MASTER_QUOTES!=='true')return summary('quote_route_disabled');
 if(quoteEvidence&&!recurringEnabled&&env.COPY_TRADING_DEMO_PILOT_ENABLED!=='true')return summary('quote_route_disabled');
 const current=()=>{try{return getAccessToken()===token;}catch{return false;}};
 const {currency}=await verifyFollowerAccountOwnership({accountId,accountType:'demo',accessToken:token},{fetcher,requireCurrency:true});
 if((bulk&&bulkMasterScope(env)?.currency!==currency)||(expectedCurrency!==undefined&&expectedCurrency!==currency))return summary('currency_mismatch');
 const request=Object.freeze({...supplied,parameters:Object.freeze({...supplied.parameters,currency})});
 const quote=quoteEvidence?prepareMasterQuote(quoteEvidence,request,clock):null;
 if(quote&&!quote.fresh())return summary('quote_stale',{operationId});
 if(!current())return summary('session_changed');
 const url=await getSocketUrl(accountId,token,'demo',fetcher);
 if(!current())return summary('session_changed');
 const identity=Object.freeze({accountId,accountType:'demo',currency,simulated:false});
 const fingerprint=createHash('sha256').update(JSON.stringify(['master-demo-order-v1',accountId,operationId,request,...(quote?[quote.expected]:[]),...(entry?[entry.expected]:[])])).digest('hex');
 const correlation=createMasterTransportCorrelator({identity,env,clock});
 const pilotEnabled=!bulk&&!recurringEnabled&&env.COPY_TRADING_MASTER_BROADCAST_CONTROLS!=='true'&&env.COPY_TRADING_DEMO_PILOT_ENABLED==='true';
 const pipeline=bulk||pilotEnabled||recurringEnabled?null:createMasterPaperPipeline({identity,env,getAccessToken,query,fetcher,socketFactory,clock});
 try{
  const result=await new Promise(resolve=>{
   let socket,timer,done=false,stage='connecting',claimAttempted=false,sendAttempted=false,wireBuy=request;
   const finish=(state,receipt=null,message=null)=>{
    if(done)return;done=true;clearTimeout(timer);
    if(socket){
     for(const [event,fn] of [['open',onOpen],['message',onMessage],['error',onError],['close',onError]])try{socket.removeEventListener(event,fn);}catch{}
     try{socket.close();}catch{}
    }
    resolve({state,receipt,message});
   };
   const uncertain=()=>sendAttempted?'purchase_outcome_unknown':claimAttempted?'claim_outcome_unknown':'connection_unavailable';
   const onError=()=>finish(uncertain());
   const onOpen=()=>{
    if(done||stage!=='connecting')return;
    if(!current()){finish('session_changed');return;}
    stage='balance';
    try{socket.send(JSON.stringify({balance:1,req_id:1}));}catch{onError();}
   };
   const claimAndSend=async()=>{
    stage='claiming';claimAttempted=true;
    try{
     // Trusted internal dependency only. Must commit a unique operation
     // claim before returning. No token is included in the claim.
     const claim=await claimMasterOrder(Object.freeze({operationId,accountId,accountType:'demo',fingerprint,stakeMinor:Math.round(request.price*100),currency}));
     if(done)return;
     if(claim?.state!=='claimed'||claim.operationId!==operationId||claim.accountId!==accountId||claim.fingerprint!==fingerprint){finish('claim_not_confirmed');return;}
     if(!current()){finish('claim_consumed_session_changed');return;}
     if(quote){
      if(!quote.fresh()){finish('quote_stale');return;}
      stage='quote';
      socket.send(JSON.stringify(quote.request));
      return;
     }
     sendBuy();
    }catch{onError();}
   };
   const sendBuy=()=>{
    if(!current()){finish('claim_consumed_session_changed');return;}
    if(quote&&!quote.fresh()){finish('quote_stale');return;}
    if(entry&&!entry.fresh()){finish('entry_stale');return;}
    if(!correlation.recordSent(wireBuy)||(pipeline&&!pipeline.recordSent(request))){finish('claim_consumed_not_sent');return;}
    stage='buy';sendAttempted=true;
    try{socket.send(JSON.stringify(wireBuy));}catch{onError();}
   };
   const onMessage=event=>{
    if(done||typeof event.data!=='string'||event.data.length>131072)return;
    let message;
    try{message=JSON.parse(event.data);}catch{return;}
    if(stage==='balance'&&message?.req_id===1){
     const b=message.balance;
     if(message.error||message.msg_type!=='balance'||b?.loginid!==accountId||b.currency!==currency||
      typeof b.balance!=='number'||!Number.isFinite(b.balance)||b.balance<request.price||!current()){finish('balance_identity_unverified');return;}
     void claimAndSend();return;
    }
    if(stage==='quote'&&message?.req_id===quote.request.req_id){
     if(!quote.matches(message)||!correlation.recordQuoted(quote.request,message)){finish('quote_stale');return;}
     wireBuy=Object.freeze({buy:message.proposal.id,price:request.price,req_id:4});
     sendBuy();return;
    }
    if(stage!=='buy'||message?.req_id!==wireBuy.req_id)return;
    if(!current()){finish('purchase_outcome_unknown');return;}
    if(message.msg_type!=='buy'&&!message.error)return;
    const receipt=correlation.acceptReceived(message);
    if(!receipt){finish('purchase_outcome_unknown');return;}
    finish('purchase_response_correlated',receipt,message);
   };
   try{
    socket=socketFactory(url);timer=setTimeout(onError,timeoutMs);
    for(const [event,fn] of [['open',onOpen],['message',onMessage],['error',onError],['close',onError]])socket.addEventListener(event,fn);
   }catch{onError();}
  });
  if(!result.receipt||!current())return summary(result.receipt?'purchase_outcome_unknown':result.state,{operationId});
  if(bulk||pilotEnabled||recurringEnabled){
   let demoCopy;
   try{demoCopy=bulk?await executeBulkCopyFromMaster({receipt:result.receipt,masterAccessToken:token,current},{env,query,fetcher,socketFactory,clock,timeoutMs}):recurringEnabled?await executeDemoCopyFromMaster({receipt:result.receipt,masterAccessToken:token,current},{env,query,fetcher,socketFactory,clock,timeoutMs}):await executeDemoCopyPilot({receipt:result.receipt,masterAccessToken:token,claimMasterOrder,current},{env,fetcher,socketFactory,clock,timeoutMs});}
   catch{demoCopy={state:'outcome_unknown',accountType:'demo',retryAllowed:false};}
   // A copy failure never invalidates or retries the master purchase.
   return summary('purchase_response_correlated',{operationId,contractId:result.receipt.hint.contractId,transactionId:result.receipt.hint.transactionId,
    ...confirmedBuyPayout(result.message,request.price),
    brokerContractVerified:demoCopy.masterVerified===true,demoCopy});
  }
  // Independent broker lookup and inert paper routing. No raw reply or
  // credential is returned to the caller. A failed copy lookup is not
  // a reason to repeat the already submitted master order.
  const paper=await pipeline.acceptReceived(result.message);
  return summary('purchase_response_correlated',{operationId,contractId:result.receipt.hint.contractId,transactionId:result.receipt.hint.transactionId,
    ...confirmedBuyPayout(result.message,request.price),
   brokerContractVerified:['paper_complete','partial_unknown'].includes(paper.state),paper});
 }finally{correlation.close();pipeline?.close();token=undefined;}
}
