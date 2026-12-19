import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmedPurchaseHint,observeWebsitePurchases,subscribeWebsitePurchases,proposalMetadata} from '../../src/services/copy-trading-events.mjs';
const identity={accountId:'CR123',currency:'USD'};
const reply={msg_type:'buy',buy:{contract_id:123,transaction_id:456,buy_price:1},echo_req:{buy:'1',price:1,parameters:{amount:1,basis:'stake',currency:'USD',contract_type:'DIGITEVEN',underlying_symbol:'R_100',duration:1,duration_unit:'t'}}};
test('captures direct purchase metadata without exposing raw requests or credentials',()=>{
 const hint=confirmedPurchaseHint({...reply,echo_req:{...reply.echo_req,token:'not emitted'}},identity,100);
 assert.deepEqual(hint,{kind:'website.purchase.confirmed_hint',accountId:'CR123',currency:'USD',contractId:'123',transactionId:'456',buyPrice:1,observedAt:100,parameters:{contractType:'DIGITEVEN',market:'R_100',basis:'stake',amount:1,duration:1,durationUnit:'t'},proposalId:null,metadataComplete:true,serverVerified:false});
});
test('rejects errors, malformed buys, simulated identities and currency mismatches',()=>{
 for(const input of [{...reply,error:{}},{...reply,msg_type:'proposal'},{...reply,buy:{...reply.buy,buy_price:2}},{...reply,buy:{...reply.buy,contract_id:'bad'}},{...reply,buy:{...reply.buy,currency:'EUR'}},{...reply,echo_req:{}}])assert.equal(confirmedPurchaseHint(input,identity),null);
 assert.equal(confirmedPurchaseHint(reply,{...identity,simulated:true}),null);
 assert.equal(confirmedPurchaseHint(reply,{...identity,accountId:'CR123_ADMIN_TEST'}),null);
});
test('proposal-backed or unsupported metadata is never guessed',()=>{
 const hint=confirmedPurchaseHint({...reply,echo_req:{buy:'quote-id',price:1}},identity);
 assert.equal(hint.proposalId,'quote-id');
 assert.equal(hint.metadataComplete,false);
 assert.equal(hint.parameters,null);
 const unsupported=confirmedPurchaseHint({...reply,echo_req:{...reply.echo_req,parameters:{...reply.echo_req.parameters,multiplier:100}}},identity);
 assert.equal(unsupported.metadataComplete,false);
});
test('read-only socket observer deduplicates, drops account changes and cleans up',async()=>{
 class Socket extends EventTarget{
  readyState=1;
  sends=0;
  send(){this.sends++;}
  emit(body){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(body)}));}
 }
 const socket=new Socket(),events=[];
 let active=identity;
 const stop=subscribeWebsitePurchases(event=>events.push(event));
 try{
  const send=socket.send;
  observeWebsitePurchases(socket,()=>active);
  observeWebsitePurchases(socket,()=>active);
  socket.emit(reply);socket.emit(reply);
  await Promise.resolve();
  assert.equal(events.length,1);
  socket.emit({...reply,buy:{...reply.buy,contract_id:124}});
  active={accountId:'CR999',currency:'USD'};
  await Promise.resolve();
  assert.equal(events.length,1);
  socket.readyState=3;
  socket.dispatchEvent(new Event('close'));
  socket.readyState=1;socket.emit(reply);
  await Promise.resolve();
  assert.equal(events.length,1);
  assert.equal(socket.send,send);
  assert.equal(socket.sends,0);
 }finally{stop();}
});

const quote=(overrides={})=>({msg_type:'proposal',proposal:{id:'quote-id',ask_price:1},echo_req:{proposal:1,subscribe:1,req_id:11,passthrough:{secret:'ignored'},...reply.echo_req.parameters},...overrides});
const proposalBuy=(contractId=130,price=1)=>({...reply,buy:{...reply.buy,contract_id:contractId,buy_price:price},echo_req:{buy:'quote-id',price}});
class ProposalSocket extends EventTarget{
 readyState=1;
 emit(body){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(body)}));}
}
test('normalizes proposal parameters, not passthrough or unsupported terms',()=>{
 const data=proposalMetadata(quote(),identity,100);
 assert.deepEqual(data.parameters,{contractType:'DIGITEVEN',market:'R_100',basis:'stake',amount:1,duration:1,durationUnit:'t'});
 assert.equal(data.observedAt,100);
 assert.equal(JSON.stringify(data).includes('secret'),false);
 assert.equal(proposalMetadata(quote({echo_req:{...quote().echo_req,multiplier:10}}),identity),null);
 const digits={...quote().echo_req,contract_type:'DIGITMATCH',barrier:5,selected_tick:5};
 assert.equal(proposalMetadata(quote({echo_req:digits}),identity).parameters.barrier,'5');
 assert.equal(proposalMetadata(quote({echo_req:{...digits,selected_tick:4}}),identity),null);
});
test('matches a fresh same-socket quote to a purchase without making requests',async()=>{
 const socket=new ProposalSocket(),events=[];
 const stop=subscribeWebsitePurchases(event=>events.push(event));
 try{
  observeWebsitePurchases(socket,()=>identity);
  socket.emit(quote());socket.emit(proposalBuy());
  await Promise.resolve();
  assert.equal(events.length,1);
  assert.equal(events[0].metadataComplete,true);
  assert.equal(events[0].parameters.market,'R_100');
  assert.equal(events[0].serverVerified,false);
  socket.emit(proposalBuy(131));await Promise.resolve();
  assert.equal(events[1].metadataComplete,false);
 }finally{stop();}
});
test('missing, mismatched, conflicting, stale or switched-account quotes stay incomplete',async()=>{
 const socket=new ProposalSocket(),events=[];
 let active=identity;
 const stop=subscribeWebsitePurchases(event=>events.push(event));
 const realNow=Date.now;let now=100000;Date.now=()=>now;
 try{
  observeWebsitePurchases(socket,()=>active);
  socket.emit(proposalBuy(140));
  socket.emit(quote());socket.emit(proposalBuy(141,2));
  socket.emit(quote());socket.emit(quote({echo_req:{...quote().echo_req,contract_type:'DIGITODD'}}));socket.emit(proposalBuy(142));
  socket.emit(quote());now+=60001;socket.emit(proposalBuy(143));
  socket.emit(quote());active={accountId:'CR999',currency:'USD'};socket.emit(proposalBuy(144));
  await Promise.resolve();
  // Account changes also invalidate queued earlier deliveries.
  assert.equal(events.length,1);
  assert.equal(events[0].contractId,'144');
  assert.equal(events[0].metadataComplete,false);
  socket.emit(quote());socket.emit(proposalBuy(145,2));
  socket.emit(quote());socket.emit(quote({echo_req:{...quote().echo_req,contract_type:'DIGITODD'}}));socket.emit(proposalBuy(146));
  socket.emit(quote());now+=60001;socket.emit(proposalBuy(147));
  await Promise.resolve();
  assert.deepEqual(events.slice(1).map(e=>[e.contractId,e.metadataComplete]),[['145',false],['146',false],['147',false]]);
 }finally{Date.now=realNow;stop();}
});
