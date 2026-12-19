// Read-only hints from the website's existing authenticated purchase socket.
// These are not trusted server evidence and MUST NOT authorize copy orders.
// No credential storage, broker writes, network requests or trade dispatch.
const observers=new WeakMap();
const subscribers=new Set();
const MAX_PROPOSALS=512;
const PROPOSAL_MAX_AGE_MS=60000;
const proposalIdOf=value=>typeof value==='string'&&/^[A-Za-z0-9_+\/=.-]{1,256}$/.test(value)&&value!=='1'?value:null;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const account=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id)&&!/_ADMIN_TEST$/i.test(id);
const id=value=>{
 const text=typeof value==='number'||typeof value==='string'?String(value):'';
 return /^\d{1,16}$/.test(text)&&Number.isSafeInteger(Number(text))&&Number(text)>0?text:null;
};
const positive=value=> (typeof value==='number'||(typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value)))&&Number.isFinite(Number(value))&&Number(value)>0?Number(value):null;
const currency=value=>typeof value==='string'&&/^[A-Z0-9]{2,12}$/.test(value);
const symbol=value=>typeof value==='string'&&/^[A-Za-z0-9_]{1,40}$/.test(value);
const types=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
function directParameters(p,accountCurrency){
 if(!p||typeof p!=='object'||!types.has(p.contract_type)||p.currency!==accountCurrency||!symbol(p.underlying_symbol??p.symbol)||!['stake','payout'].includes(p.basis)||!positive(p.amount)||!Number.isSafeInteger(Number(p.duration))||Number(p.duration)<=0||!['t','s','m','h','d'].includes(p.duration_unit))return null;
 const fields={contractType:p.contract_type,market:p.underlying_symbol??p.symbol,basis:p.basis,amount:Number(p.amount),duration:Number(p.duration),durationUnit:p.duration_unit};
 if(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER'].includes(p.contract_type)){
  if(!/^[0-9]$/.test(String(p.barrier??'')))return null;
  fields.barrier=String(p.barrier);
  if(p.selected_tick!=null&&String(p.selected_tick)!==fields.barrier)return null;
 }else if(p.barrier!=null||p.barrier2!=null||p.selected_tick!=null)return null;
 // Do not infer unsupported parameter sets as equivalent trades.
 const allowed=new Set(['contract_type','currency','underlying_symbol','symbol','basis','amount','duration','duration_unit','barrier','selected_tick']);
 if(Object.keys(p).some(k=>!allowed.has(k)))return null;
 return Object.freeze(fields);
}
export function confirmedPurchaseHint(message,identity,now=Date.now()){
 if(!account(identity?.accountId)||!currency(identity.currency)||identity.simulated===true||message?.msg_type!=='buy'||message.error)return null;
 const buy=message.buy,echo=message.echo_req;
 if(!buy||!echo||typeof echo!=='object'||!own(echo,'buy'))return null;
 const contractId=id(buy.contract_id),buyPrice=positive(buy.buy_price),maxPrice=positive(echo.price);
 if(!contractId||buyPrice===null||maxPrice===null||buyPrice>maxPrice)return null;
 if(buy.currency!=null&&buy.currency!==identity.currency)return null;
 const transactionId=id(buy.transaction_id);
 const params=directParameters(echo.parameters,identity.currency);
 const proposalId=!echo.parameters?proposalIdOf(echo.buy):null;
 return Object.freeze({kind:'website.purchase.confirmed_hint',accountId:identity.accountId,currency:identity.currency,
  contractId,transactionId,buyPrice,observedAt:now,parameters:params,proposalId,
  metadataComplete:Boolean(params),serverVerified:false});
}
// Match proposal-backed purchases only to a fresh quote observed on the
// same authorized socket. Never copy raw passthrough or request credentials.
export function proposalMetadata(message,identity,now=Date.now()){
 if(!account(identity?.accountId)||!currency(identity.currency)||identity.simulated===true||message?.msg_type!=='proposal'||message.error)return null;
 const quote=message.proposal,echo=message.echo_req;
 const proposalId=proposalIdOf(quote?.id),askPrice=positive(quote?.ask_price);
 if(!proposalId||askPrice===null||!echo||echo.proposal!==1||typeof echo!=='object')return null;
 if(quote.currency!=null&&quote.currency!==identity.currency)return null;
 const {proposal,subscribe,req_id,passthrough,...parameters}=echo;
 const normalized=directParameters(parameters,identity.currency);
 if(!normalized)return null;
 return Object.freeze({proposalId,askPrice,accountId:identity.accountId,currency:identity.currency,parameters:normalized,observedAt:now});
}
function cacheProposal(state,quote){
 const prior=state.proposals.get(quote.proposalId);
 // An ID with conflicting contract terms must not be reused. Poison it
 // until evicted rather than guess which proposal the purchase used.
 const conflict=prior&&(prior.conflict||JSON.stringify(prior.parameters)!==JSON.stringify(quote.parameters));
 state.proposals.delete(quote.proposalId);
 state.proposals.set(quote.proposalId,conflict?{conflict:true}:quote);
 if(state.proposals.size>MAX_PROPOSALS)state.proposals.delete(state.proposals.keys().next().value);
}
function resolveProposalHint(hint,state){
 if(!hint.proposalId||hint.metadataComplete)return hint;
 const quote=state.proposals.get(hint.proposalId);
 // Consume the observation once; no repeated proposal-ID purchases are
 // inferred to have matching terms without a fresh quote.
 state.proposals.delete(hint.proposalId);
 if(!quote||quote.conflict||quote.accountId!==hint.accountId||quote.currency!==hint.currency||
    hint.observedAt<quote.observedAt||hint.observedAt-quote.observedAt>PROPOSAL_MAX_AGE_MS||
    quote.askPrice!==hint.buyPrice)return hint;
 return Object.freeze({...hint,parameters:quote.parameters,metadataComplete:true});
}
export function subscribeWebsitePurchases(listener){
 if(typeof listener!=='function')throw Error('Purchase observer must be a function.');
 subscribers.add(listener);
 return ()=>subscribers.delete(listener);
}
export function observeWebsitePurchases(socket,getIdentity){
 if(!socket||typeof socket.addEventListener!=='function'||typeof getIdentity!=='function')return;
 const previous=observers.get(socket);
 if(previous){previous.identity=getIdentity;previous.proposals.clear();previous.identityKey=null;previous.generation++;return;}
 const state={identity:getIdentity,seen:new Set(),proposals:new Map(),identityKey:null,generation:0};
 const onMessage=event=>{
  if(typeof event.data!=='string'||event.data.length>65536||socket.readyState!==1)return;
  try{
   const identity=state.identity();
   const key=account(identity?.accountId)&&currency(identity.currency)&&identity.simulated!==true?identity.accountId+':'+identity.currency:null;
   if(key!==state.identityKey){state.proposals.clear();state.identityKey=key;state.generation++;}
   if(!key)return;
   const message=JSON.parse(event.data);
   if(message?.msg_type==='proposal'){
    const quote=proposalMetadata(message,identity);
    if(quote)cacheProposal(state,quote);
    return;
   }
   if(!subscribers.size)return;
   const purchase=confirmedPurchaseHint(message,identity);
   if(!purchase)return;
   const hint=resolveProposalHint(purchase,state);
   const purchaseKey=hint.accountId+':'+hint.contractId;
   if(state.seen.has(purchaseKey))return;
   state.seen.add(purchaseKey);
   if(state.seen.size>4000)state.seen.delete(state.seen.values().next().value);
   // Defer delivery so observation cannot delay the broker response handler.
   const generation=state.generation;
   queueMicrotask(()=>{
    try{
     const current=state.identity();
     if(state.generation!==generation||socket.readyState!==1||current?.accountId!==hint.accountId||current.currency!==hint.currency||current.simulated===true)return;
     for(const listener of [...subscribers]){try{listener(hint);}catch{/* isolate consumer failures */}}
    }catch{/* identity changed */}
   });
  }catch{/* malformed or irrelevant message: never affect trading */}
 };
 const close=()=>{
  socket.removeEventListener('message',onMessage);
  socket.removeEventListener('close',close);
  state.seen.clear();
  state.proposals.clear();
  state.generation++;
  observers.delete(socket);
 };
 try{
  socket.addEventListener('message',onMessage);
  socket.addEventListener('close',close);
  observers.set(socket,state);
 }catch{/* observation unavailable, no orders or trading changes */}
}
