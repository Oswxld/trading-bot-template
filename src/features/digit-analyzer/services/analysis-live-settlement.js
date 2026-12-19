import { isVerifiedSettlement } from '@/pages/bulk-trader/bulk-contract-monitor';

// A single local event listener per socket, shared by all overlapping order
// workers. The existing authenticated subscriptions provide the actual
// events: no new broker subscription per contract.
const feeds=new WeakMap();
function openFeed(api){
 const socket=api?.connection;
 if(!socket||typeof socket!=='object')return null;
 let feed=feeds.get(socket);
 if(feed){feed.users++;return feed;}
 feed={users:1,closed:new Map(),sold:new Map(),subscription:null};
 const put=(map,id,value)=>{map.delete(id);map.set(id,value);while(map.size>2000)map.delete(map.keys().next().value);};
 try{
  feed.subscription=api.onMessage?.().subscribe(event=>{
   if(api.connection!==socket||socket.readyState!==1)return;
   const data=event?.data||event,c=data?.proposal_open_contract,t=data?.transaction;
   if(data?.msg_type==='proposal_open_contract'&&isVerifiedSettlement(c))put(feed.closed,String(c.contract_id),{contract:c,at:Date.now(),source:data?.subscription?.id&&data?.echo_req?.contract_id==null?'subscription':data?.subscription?.id?'subscription':'status-event'});
   if(data?.msg_type==='transaction'&&t?.action==='sell'&&/^\d+$/.test(String(t.contract_id??''))){
    const id=String(t.contract_id);if(!feed.sold.has(id))put(feed.sold,id,Date.now());
   }
  });
 }catch{/* bounded one-shot recovery remains available */}
 feeds.set(socket,feed);return feed;
}

export function createSettlementObserver(api,canObserve,options={}){
 const socket=api?.connection,feed=openFeed(api),openedAt=Date.now();
 let closed=false;
 const stats={subscriptionConfirmations:0,statusEventConfirmations:0,lookupConfirmations:0,lookupAttempts:0,unconfirmed:0};
 const allowed=()=>!closed&&canObserve()&&api?.connection===socket&&socket?.readyState===1;
 const close=()=>{
  if(closed)return;closed=true;
  if(feed&&--feed.users===0){feed.subscription?.unsubscribe?.();if(feeds.get(socket)===feed)feeds.delete(socket);}
 };
 // Begin watching before the buy, so a one-tick close arriving before its
 // acknowledgement is not missed. Only an exact confirmed ID may settle.
 function waitFor(contractId,request,timeoutMs=120000){
  const id=String(contractId),started=Date.now(),deadline=started+timeoutMs;
  return new Promise(resolve=>{
   let done=false,inflight=false,timer,lastCheck=0,nextCheck=started+(feed?.subscription?3500:1200);
   const finish=(value,source)=>{if(done)return;done=true;clearInterval(timer);if(source==='subscription')stats.subscriptionConfirmations++;else if(source==='status-event')stats.statusEventConfirmations++;else if(source==='lookup')stats.lookupConfirmations++;else if(!value)stats.unconfirmed++;resolve(value);};
   const valid=()=>!done&&allowed()&&Date.now()<deadline;
   const accept=c=>valid()&&isVerifiedSettlement(c)&&String(c.contract_id)===id;
   const check=()=>{
    if(!valid()){finish(null);return;}
    const event=feed?.closed.get(id);
    if(event&&event.at>=openedAt&&accept(event.contract)&&(!options.acceptEvent||options.acceptEvent(event.contract))){finish(event.contract,event.source);return;}
    const soldAt=feed?.sold.get(id);
    const now=Date.now();
    const fast=soldAt!==undefined&&soldAt>=openedAt&&now>=soldAt+1500&&lastCheck<soldAt;
    const streamGrace=options.streamActive?.()&&lastCheck===0&&now<started+6000;
    if(inflight||streamGrace||(!fast&&now<nextCheck))return;
    inflight=true;lastCheck=now;nextCheck=now+10000;stats.lookupAttempts++;
    Promise.resolve().then(()=>request(api,{proposal_open_contract:1,contract_id:Number(id)},valid,12000,'settlement'))
     .then(reply=>{const c=reply?.proposal_open_contract;if(accept(c))finish(c,'lookup');})
     .catch(()=>{/* a failed status read is never evidence of a failed purchase */})
     .finally(()=>{inflight=false;});
   };
   timer=setInterval(check,100);check();
  });
 }
 return {waitFor,close,diagnostics:()=>({...stats})};
}
