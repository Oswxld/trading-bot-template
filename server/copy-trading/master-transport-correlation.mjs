// Internal connection-local boundary for a FUTURE server-owned transport.
// Only trusted transport callbacks may invoke these methods. JSON sent by
// a browser cannot establish origin, including copies of broker responses.
// No network requests, purchases, credentials, database writes or HTTP route.
import {masterConfig} from './master-identity.mjs';
import {proposalMetadata,confirmedPurchaseHint} from '../../src/services/copy-trading-events.mjs';

const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const BARRIER_TYPES=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const MAX_PENDING=256;
const TIMEOUT_MS=10000;
const id=v=>Number.isSafeInteger(v)&&v>0;
const keys=(o,expected)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===expected.length&&expected.every(k=>Object.hasOwn(o,k));
function stakeMinor(value){
 if(typeof value!=='number'&&typeof value!=='string')return null;
 const s=String(value);
 if(! /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(s))return null;
 const [whole,fraction='']=s.split('.');
 const n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return n>0&&n<=100000000?n:null;
}
function directSnapshot(request,currency){
 if(!keys(request,['buy','price','parameters','req_id'])||request.buy!=='1'||!id(request.req_id))return null;
 const p=request.parameters;
 if(!p||!TYPES.has(p.contract_type))return null;
 const barrier=BARRIER_TYPES.has(p.contract_type);
 if(!keys(p,['amount','basis','contract_type','currency','duration','duration_unit','underlying_symbol',...(barrier?['barrier']:[])]))return null;
 const amount=stakeMinor(p.amount),price=stakeMinor(request.price);
 if(amount===null||price!==amount||p.currency!==currency||p.basis!=='stake'||p.duration_unit!=='t'||!Number.isSafeInteger(p.duration)||p.duration<1||p.duration>10||
 typeof p.underlying_symbol!=='string'||! /^[A-Za-z0-9_]{1,40}$/.test(p.underlying_symbol))return null;
 if(barrier&&(typeof p.barrier!=='string'||! /^[0-9]$/.test(p.barrier)||(p.contract_type==='DIGITOVER'&&p.barrier==='9')||(p.contract_type==='DIGITUNDER'&&p.barrier==='0')))return null;
 return Object.freeze({reqId:request.req_id,stakeMinor:amount,contractType:p.contract_type,market:p.underlying_symbol,duration:p.duration,barrier:barrier?p.barrier:null});
}
const same=(a,b)=>a&&b&&Object.keys(a).every(k=>a[k]===b[k]);

export function createMasterTransportCorrelator({identity,env=process.env,clock=Date.now,mode='demo'}={}){
 const config=masterConfig(env);
 if(!config||!['demo','real'].includes(mode)||(mode==='real'&&env.COPY_TRADING_REAL_MASTER_TRANSPORT!=='true')||identity?.accountId!==config[mode]||identity.accountType!==mode||identity.simulated!==false||
 typeof identity.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(identity.currency)||typeof clock!=='function')throw Error('MASTER_TRANSPORT_UNAVAILABLE');
 // Capture immutable account metadata, not a mutable identity reference.
 const account=Object.freeze({accountId:identity.accountId,currency:identity.currency,simulated:false});
 const pending=new Map(),quotes=new Map(),usedQuotes=new Set();
 let closed=false,lastRequestId=0,lastTime=-1;
 function time(){
  const now=clock();
  // A backwards or invalid clock invalidates the connection rather than
  // reviving expired requests. The owner must open a new correlator.
  if(!Number.isSafeInteger(now)||now<lastTime||now<0){close();return null;}
  lastTime=now;
  for(const [key,entry] of pending)if(now-entry.sentAt>TIMEOUT_MS)pending.delete(key);
  for(const [key,entry] of quotes)if(now-entry.observedAt>4000)quotes.delete(key);
  return now;
 }
 function close(){closed=true;pending.clear();quotes.clear();usedQuotes.clear();}
 // Called only by a server-owned proposal response callback. Bind the
 // exact sent request to the echoed terms and cache a single-use quote.
 function recordQuoted(request,message){
  if(closed)return false;
  const now=time();
  if(now===null||request?.proposal!==1||message?.req_id!==request.req_id||!id(request.req_id)||request.req_id<=lastRequestId||
     !keys(message.echo_req,Object.keys(request))||!Object.keys(request).every(k=>request[k]===message.echo_req[k]))return false;
  const {proposal,req_id,...parameters}=request;
  const quote=proposalMetadata(message,account,now);
  if(!quote)return false;
  const payoutBasis=parameters.basis==='payout';
  if(payoutBasis&&(stakeMinor(parameters.amount)===null||
     stakeMinor(message.proposal?.payout)!==stakeMinor(parameters.amount)||quote.askPrice>=Number(parameters.amount)))return false;
  const effective=payoutBasis?{...parameters,basis:'stake',amount:quote.askPrice}:parameters;
  const snapshot=directSnapshot({buy:'1',price:effective.amount,parameters:effective,req_id},account.currency);
  if(!snapshot||stakeMinor(quote.askPrice)!==snapshot.stakeMinor||quotes.has(quote.proposalId)||usedQuotes.has(quote.proposalId)||usedQuotes.size>=MAX_PENDING||quotes.size>=MAX_PENDING)return false;
  lastRequestId=request.req_id;
  // The authenticated matching payout quote proves its actual stake. Follower
  // settings size from confirmed spend, not the master's requested payout.
  quotes.set(quote.proposalId,payoutBasis?Object.freeze({...quote,parameters:Object.freeze({...quote.parameters,basis:'stake',amount:quote.askPrice})}):quote);
  return true;
 }
 function quoteSnapshot(request,now){
  if(!keys(request,['buy','price','req_id'])||!id(request.req_id))return null;
  const quote=quotes.get(request.buy);
  if(!quote||now-quote.observedAt>4000||stakeMinor(request.price)!==stakeMinor(quote.askPrice))return null;
  quotes.delete(request.buy);
  usedQuotes.add(request.buy);
  return Object.freeze({reqId:request.req_id,stakeMinor:stakeMinor(request.price),proposalId:request.buy,parameters:quote.parameters});
 }
 function recordSent(request){
  if(closed)return false;
  const now=time();
  if(now===null)return false;
  const snapshot=directSnapshot(request,account.currency)||quoteSnapshot(request,now);
  if(!snapshot||snapshot.reqId<=lastRequestId)return false;
  // IDs must increase, even when the buffer is full. Do not recycle IDs.
  lastRequestId=snapshot.reqId;
  if(pending.size>=MAX_PENDING)return false;
  pending.set(snapshot.reqId,{snapshot,sentAt:now});
  return true;
 }
 function acceptReceived(message){
  if(closed)return null;
  const now=time();
  if(now===null||!id(message?.req_id))return null;
  const entry=pending.get(message.req_id);
  if(!entry)return null;
  // Consume once on a terminal buy response or error, including malformed
  // terminal responses. Never infer successful execution after ambiguity.
  if(message.msg_type!=='buy'&&!message.error)return null;
  pending.delete(message.req_id);
  if(message.error||message.msg_type!=='buy')return null;
  const quoted=entry.snapshot.proposalId;
  const echo=quoted?message.echo_req:directSnapshot(message.echo_req,account.currency);
  if(quoted?(!keys(echo,['buy','price','req_id'])||echo.buy!==quoted||echo.req_id!==entry.snapshot.reqId||stakeMinor(echo.price)!==entry.snapshot.stakeMinor):!same(entry.snapshot,echo))return null;
  if(stakeMinor(message.buy?.buy_price)!==entry.snapshot.stakeMinor)return null;
  let hint=confirmedPurchaseHint(message,account,now);
  if(quoted&&hint?.proposalId===quoted)hint=Object.freeze({...hint,metadataComplete:true,parameters:entry.snapshot.parameters});
  // The pinned buy response schema has no currency field. The exact echoed
  // currency and authenticated connection bind the hint; a conflicting
  // optional currency still fails in confirmedPurchaseHint. Broker lookup
  // independently checks the actual contract currency.
  if(!hint?.metadataComplete||!hint.transactionId)return null;
  return Object.freeze({kind:'server.transport.correlated_purchase',accountType:mode,requestId:entry.snapshot.reqId,sentAt:entry.sentAt,observedAt:now,
   hint,transportCorrelated:true,brokerContractVerified:false,websiteOriginVerified:false,fullParametersVerified:false,paperOnly:mode==='demo',executionAuthorized:false});
 }
 return Object.freeze({recordQuoted,recordSent,acceptReceived,close});
}
