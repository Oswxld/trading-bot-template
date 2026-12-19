import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMasterTransportCorrelator} from './master-transport-correlation.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const identity={accountId:'DOT100',accountType:'demo',currency:'USD',simulated:false};
const request=(req_id=1)=>({buy:'1',price:1.25,req_id,parameters:{amount:1.25,basis:'stake',contract_type:'DIGITOVER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}});
const response=(req=request())=>({msg_type:'buy',req_id:req.req_id,echo_req:req,buy:{contract_id:12345,transaction_id:67890,buy_price:1.25,currency:'USD'}});
const make=options=>createMasterTransportCorrelator({identity,env,clock:()=>10000,...options});
test('correlates one exact direct purchase but never authorizes execution',()=>{
 const c=make();assert.equal(c.acceptReceived(response()),null);
 assert.equal(c.recordSent(request()),true);
 const receipt=c.acceptReceived(response());
 assert.equal(receipt.kind,'server.transport.correlated_purchase');
 assert.equal(receipt.hint.contractId,'12345');
 assert.equal(receipt.hint.parameters.barrier,'4');
 assert.equal(receipt.transportCorrelated,true);
 assert.equal(receipt.brokerContractVerified,false);
 assert.equal(receipt.websiteOriginVerified,false);
 assert.equal(receipt.fullParametersVerified,false);
 assert.equal(receipt.executionAuthorized,false);
 assert.equal(c.acceptReceived(response()),null);
 assert.equal(c.recordSent(request()),false);
});
test('rejects nonmaster, real, synthetic and missing account currency',()=>{
 for(const i of [{...identity,accountId:'DOT200'},{...identity,accountType:'real'},{...identity,simulated:true},{...identity,currency:''}]){
  assert.throws(()=>make({identity:i}),{message:'MASTER_TRANSPORT_UNAVAILABLE'});
 }
});
test('rejects mismatched terms, price or currency and consumes failed terminal response',()=>{
 for(const alter of [
  r=>({...r,echo_req:{...r.echo_req,parameters:{...r.echo_req.parameters,barrier:'5'}}}),
  r=>({...r,buy:{...r.buy,buy_price:1.24}}),
  r=>({...r,buy:{...r.buy,currency:'EUR'}}),
  r=>({...r,buy:{...r.buy,transaction_id:null}}),
  r=>({...r,error:{code:'fixture'}})
 ]){
  const c=make();c.recordSent(request());
  assert.equal(c.acceptReceived(alter(response())),null);
  assert.equal(c.acceptReceived(response()),null);
 }
});
test('snapshots immutable sent terms; wrong request ID cannot claim another purchase',()=>{
 const c=make(),r=request();c.recordSent(r);
 r.parameters.barrier='5';
 assert.equal(c.acceptReceived(response(request(2))),null);
 assert.equal(c.acceptReceived(response(r)),null);
 assert.equal(c.recordSent(request(2)),true);
 assert.ok(c.acceptReceived(response(request(2))));
});
test('expires, bounds and closes connection-local pending observations',()=>{
 let now=10000;
 const c=make({clock:()=>now});
 c.recordSent(request());now+=10001;
 assert.equal(c.acceptReceived(response()),null);
 for(let n=2;n<=257;n++)assert.equal(c.recordSent(request(n)),true);
 assert.equal(c.recordSent(request(258)),false);
 assert.ok(c.acceptReceived(response(request(2))));
 assert.equal(c.recordSent(request(258)),false);
 assert.equal(c.recordSent(request(259)),true);
 c.close();assert.equal(c.acceptReceived(response(request(259))),null);
 assert.equal(c.recordSent(request(260)),false);
});
test('clock reversal fails closed, and unsupported requests are not recorded',()=>{
 let now=10000;
 const c=make({clock:()=>now});
 assert.equal(c.recordSent({...request(),buy:'proposal-id'}),false);
 assert.equal(c.recordSent({...request(),parameters:{...request().parameters,basis:'payout'}}),false);
 assert.equal(c.recordSent({...request(),parameters:{...request().parameters,barrier:'9'}}),false);
 assert.equal(c.recordSent(request()),true);
 now--;assert.equal(c.acceptReceived(response()),null);
 now+=100;assert.equal(c.recordSent(request(2)),false);
});

test('accepts official buy receipt without a currency field, still requiring matching echo',()=>{
 const c=make();c.recordSent(request());
 const r=response();delete r.buy.currency;
 assert.equal(c.acceptReceived(r)?.hint.currency,'USD');
});
