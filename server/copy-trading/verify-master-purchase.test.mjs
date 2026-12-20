import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyMasterPurchase,readContractStatus} from './verify-master-purchase.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR123',COPY_TRADING_MASTER_DEMO_ACCOUNT:'VRTC456'};
const now=1800000000000;
const hint={kind:'website.purchase.confirmed_hint',accountId:'CR123',contractId:'123',transactionId:'456',currency:'USD',buyPrice:1,metadataComplete:true,parameters:{contractType:'DIGITEVEN',market:'R_100',duration:1,durationUnit:'t'}};
const contract={contract_id:123,transaction_ids:{buy:456},currency:'USD',buy_price:'1.00',contract_type:'DIGITEVEN',underlying_symbol:'R_100',purchase_time:now/1000};
function fixture({row=contract,accounts=[{account_id:'CR123',account_type:'real'}],url='wss://api.derivws.com/trading/v1/options/ws/real?otp=fixture',wrongReply=false}={}){
 const requests=[],frames=[],sockets=[];
 const fetcher=async (urlArg,options)=>{
  requests.push([urlArg,options.method]);
  assert.equal(options.headers.Authorization,'Bearer fixture-token');
  assert.equal(options.redirect,'error');
  return Response.json(urlArg.endsWith('/accounts')?{data:accounts}:{data:{url}});
 };
 const socketFactory=socketUrl=>{
  assert.equal(socketUrl,url);
  class Socket extends EventTarget{
   closed=false;
   send(raw){
    frames.push(JSON.parse(raw));
    const emit=data=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));
    emit({req_id:999,msg_type:'proposal_open_contract',proposal_open_contract:{contract_id:999}});
    emit({req_id:1,msg_type:'proposal_open_contract',...(wrongReply?{error:{code:'InvalidContract'}}:{proposal_open_contract:row})});
   }
   close(){this.closed=true;}
  }
  const socket=new Socket();sockets.push(socket);queueMicrotask(()=>socket.dispatchEvent(new Event('open')));return socket;
 };
 return {requests,frames,sockets,options:{env,fetcher,socketFactory,clock:()=>now}};
}
const verify=(fixture,h=hint,accountId='CR123')=>verifyMasterPurchase({accountId,accessToken:'fixture-token',hint:h},fixture.options);
test('master contract lookup performs only an account read, OTP, and correlated status read',async()=>{
 const f=fixture();
 const result=await verify(f);
 assert.deepEqual(result,{accountId:'CR123',accountType:'real',contractId:'123',transactionId:'456',currency:'USD',buyPrice:1,market:'R_100',contractType:'DIGITEVEN',purchaseTime:now/1000,brokerContractVerified:true,websiteOriginVerified:false,fullParametersVerified:false,executionAuthorized:false});
 assert.deepEqual(f.requests,[['https://api.derivws.com/trading/v1/options/accounts','GET'],['https://api.derivws.com/trading/v1/options/accounts/CR123/otp','POST']]);
 assert.deepEqual(f.frames,[{proposal_open_contract:1,contract_id:123,req_id:1}]);
 assert.equal(f.sockets[0].closed,true);
});
test('rejects unconfigured master, simulated or incomplete hint before network',async()=>{
 const f=fixture();
 await assert.rejects(verify(f,{...hint,accountId:'CR999'},'CR999'),{code:'MASTER_REQUIRED'});
 await assert.rejects(verify(f,{...hint,metadataComplete:false}),{code:'INVALID_PURCHASE_HINT'});
 await assert.rejects(verify(f,{...hint,transactionId:null}),{code:'INVALID_PURCHASE_HINT'});
 assert.equal(f.requests.length,0);
});
test('rejects broker type, missing account ownership and untrusted socket URL',async()=>{
 for(const options of [{accounts:[{account_id:'CR123',account_type:'demo'}]},{accounts:[]}]){
  const f=fixture(options);await assert.rejects(verify(f));assert.equal(f.requests.length,1);assert.equal(f.frames.length,0);
 }
 for(const url of ['wss://evil.example/trading/v1/options/ws/real?otp=fixture','wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture','wss://api.derivws.com/trading/v1/options/ws/real?otp=x&extra=y']){
  const f=fixture({url});await assert.rejects(verify(f),{code:'BROKER_SOCKET_INVALID'});assert.equal(f.frames.length,0);
 }
});
test('demo master uses only demo OTP connection',async()=>{
 const f=fixture({accounts:[{account_id:'VRTC456',account_type:'demo'}],url:'wss://api.derivws.com/trading/v1/options/ws/demo?otp=fixture'});
 const result=await verify(f,{...hint,accountId:'VRTC456'},'VRTC456');
 assert.equal(result.accountType,'demo');assert.equal(result.executionAuthorized,false);
 assert.match(f.requests[1][0],/VRTC456\/otp$/);
});
test('rejects stale, fabricated, mismatched or unavailable broker evidence',async()=>{
 for(const row of [{...contract,contract_id:999},{...contract,transaction_ids:{buy:999}},{...contract,buy_price:'2'},{...contract,underlying_symbol:'R_50'},{...contract,contract_type:'DIGITODD'},{...contract,currency:'EUR'},{...contract,purchase_time:now/1000-31},{...contract,purchase_time:undefined}]){
  const f=fixture({row});await assert.rejects(verify(f),{code:'BROKER_CONTRACT_UNVERIFIED'});assert.equal(f.sockets[0].closed,true);
 }
 const f=fixture({wrongReply:true});await assert.rejects(verify(f),{code:'BROKER_CONTRACT_UNVERIFIED'});
});
test('unresponsive socket closes on bounded deadline',async()=>{
 class Silent extends EventTarget{closed=false;close(){this.closed=true;}}
 const socket=new Silent();
 await assert.rejects(readContractStatus('wss://example.invalid','123',{socketFactory:()=>socket,timeoutMs:5}),{code:'BROKER_LOOKUP_UNAVAILABLE'});
 assert.equal(socket.closed,true);
});
