import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyFollowerContract} from './verify-follower-contract.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const now=1800000000000;
const reference={accountId:'DOT200',accountType:'demo',currency:'USD',contractId:'123',transactionId:'456',stakeMinor:50,
 contractType:'DIGITOVER',market:'R_100',barrier:'4',earliestPurchase:now/1000-100,latestPurchase:now/1000-90};
const args={accountId:'DOT200',accountType:'demo',accessToken:'fixture-token',reference};
const row={contract_id:123,transaction_ids:{buy:456},currency:'USD',buy_price:'0.50',contract_type:'DIGITOVER',underlying_symbol:'R_100',barrier:'4',
 purchase_time:now/1000-95,is_sold:0,status:'open'};
function fixture(contract=row,{accounts=[{account_id:'DOT200',account_type:'demo',currency:'USD'}],url='wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture'}={}){
 const requests=[],frames=[],sockets=[];
 const fetcher=async(u,o)=>{
  requests.push([u,o.method]);assert.equal(o.headers.Authorization,'Bearer fixture-token');assert.equal(o.redirect,'error');
  return Response.json(u.endsWith('/accounts')?{data:accounts}:{data:{url}});
 };
 const socketFactory=u=>{
  assert.equal(u,url);
  class Socket extends EventTarget{
   closed=false;
   send(raw){frames.push(JSON.parse(raw));this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({req_id:1,msg_type:'proposal_open_contract',proposal_open_contract:contract})}));}
   close(){this.closed=true;}
  }
  const s=new Socket();sockets.push(s);queueMicrotask(()=>s.dispatchEvent(new Event('open')));return s;
 };
 return {requests,frames,sockets,deps:{env,fetcher,socketFactory,clock:()=>now}};
}
test('reads only the exact follower demo contract with no dispatch or retry authority',async()=>{
 const f=fixture(),r=await verifyFollowerContract(args,f.deps);
 assert.equal(r.state,'open');assert.equal(r.settlementVerified,false);assert.equal(r.executionAuthorized,false);assert.equal(r.retryAllowed,false);
 assert.deepEqual(f.frames,[{proposal_open_contract:1,contract_id:123,req_id:1}]);
 assert.equal(f.requests.length,2);assert.match(f.requests[1][0],/DOT200\/otp$/);assert.equal(f.sockets[0].closed,true);
});
test('verifies consistent terminal P/L in integer hundredths',async()=>{
 for(const [status,sell,profit,expected] of [['won','0.90','0.40',40],['lost','0.00','-0.50',-50],['sold','0.25','-0.25',-25]]){
  const f=fixture({...row,is_sold:1,status,transaction_ids:{buy:456,sell:789},sell_price:sell,profit});
  const result=await verifyFollowerContract(args,f.deps);
  assert.equal(result.state,'settled');assert.equal(result.settlementVerified,true);assert.equal(result.profitMinor,expected);
  assert.equal(result.sellTransactionId,'789');assert.equal(result.websiteOriginVerified,false);
 }
});
test('never releases or retries on ambiguous settlement evidence',async()=>{
 for(const changes of [{status:'cancelled',is_sold:1},{status:'won',is_sold:1,profit:'0.50',sell_price:'0.90',transaction_ids:{buy:456,sell:789}},
 {status:'lost',is_sold:1,profit:'-0.50',sell_price:'0.00',transaction_ids:{buy:456}},{status:'won',is_sold:0}]){
  const r=await verifyFollowerContract(args,fixture({...row,...changes}).deps);
  assert.equal(r.state,'reconciliation_required');assert.equal(r.settlementVerified,false);assert.equal(r.retryAllowed,false);
 }
});
test('wrong contract evidence and ownership fail closed',async()=>{
 for(const changes of [{contract_id:999},{transaction_ids:{buy:999}},{currency:'EUR'},{buy_price:'0.51'},{barrier:'5'},{purchase_time:now/1000}]){
  await assert.rejects(verifyFollowerContract(args,fixture({...row,...changes}).deps),{code:'FOLLOWER_CONTRACT_UNVERIFIED'});
 }
 const f=fixture(row,{accounts:[]});
 await assert.rejects(verifyFollowerContract(args,f.deps),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 assert.equal(f.requests.length,1);assert.equal(f.frames.length,0);
});
test('cross-mode identity, simulated account and malformed references cannot cause broker I/O',async()=>{
 const f=fixture();
 for(const change of [{accountType:'real'},{accountId:'DOT200_ADMIN_TEST'},{reference:{...reference,contractId:'0'}},{reference:{...reference,stakeMinor:0}}]){
  await assert.rejects(verifyFollowerContract({...args,...change},f.deps),{code:'FOLLOWER_REFERENCE_INVALID'});
 }
 assert.equal(f.requests.length,0);
});

const realReference={...reference,accountId:'CR200',accountType:'real'};
const realArgs={...args,accountId:'CR200',accountType:'real',reference:realReference};
const realAccounts=[{account_id:'CR200',account_type:'real',currency:'USD'}];
const realUrl='wss://api.derivws.com/trading/v1/options/ws/real?otp=fixture';
test('reads actual real contract status without authorizing a buy or retry',async()=>{
 const f=fixture({...row,is_sold:1,status:'lost',sell_price:'0.00',profit:'-0.50',transaction_ids:{buy:456,sell:789}},
  {accounts:realAccounts,url:realUrl});
 const r=await verifyFollowerContract(realArgs,f.deps);
 assert.equal(r.accountType,'real');assert.equal(r.accountId,'CR200');
 assert.equal(r.state,'settled');assert.equal(r.profitMinor,-50);
 assert.equal(r.brokerContractVerified,true);assert.equal(r.settlementVerified,true);
 assert.equal(r.executionAuthorized,false);assert.equal(r.retryAllowed,false);
 assert.deepEqual(f.frames,[{proposal_open_contract:1,contract_id:123,req_id:1}]);
 assert.match(f.requests[1][0],/CR200\/otp$/);
 assert.equal(f.sockets[0].closed,true);
});
test('rejects a real reference backed by a demo account or demo socket',async()=>{
 const wrongAccount=fixture(row,{accounts:[{...realAccounts[0],account_type:'demo'}],url:realUrl});
 await assert.rejects(verifyFollowerContract(realArgs,wrongAccount.deps),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 assert.equal(wrongAccount.requests.length,1);assert.deepEqual(wrongAccount.frames,[]);
 const wrongSocket=fixture(row,{accounts:realAccounts});
 await assert.rejects(verifyFollowerContract(realArgs,wrongSocket.deps),{code:'BROKER_SOCKET_INVALID'});
 assert.equal(wrongSocket.requests.length,2);assert.deepEqual(wrongSocket.frames,[]);
});
test('rejects real account references to either designated master or mismatched follower',async()=>{
 const f=fixture(row,{accounts:realAccounts,url:realUrl});
 for(const accountId of ['CR100','DOT100','CR201']){
  const reference=accountId==='CR201'?realReference:{...realReference,accountId};
  await assert.rejects(verifyFollowerContract({...realArgs,accountId,reference},f.deps),{code:'FOLLOWER_REFERENCE_INVALID'});
 }
 assert.equal(f.requests.length,0);
});
