// Dedicated Match Hunter subscription. No individual contract subscriptions
// and never forget_all (other application modules may own streams).
const streams=new WeakMap();
let nextId=160000000+Math.floor(Math.random()*1000000);
export function acquireSharedSettlementStream(api,identity,request,forget){
 const socket=api?.connection;
 if(!socket||socket.readyState!==1||!identity())return null;
 let state=streams.get(socket);
 if(state){if(state.closing)return null;state.users++;return handle(state);}
 state={users:1,closing:false,status:'opening',id:null,requestId:++nextId,subscription:null,close:null,ready:null};
 streams.set(socket,state);
 const cleanup=()=>{
  state.subscription?.unsubscribe?.();
  socket.removeEventListener?.('close',onClose);
  if(streams.get(socket)===state)streams.delete(socket);
 };
 const onClose=()=>{state.status='disconnected';cleanup();};
 socket.addEventListener?.('close',onClose);
 const ownsReply=data=>Number(data?.req_id??data?.echo_req?.req_id)===state.requestId&&data?.echo_req?.proposal_open_contract===1&&data?.echo_req?.subscribe===1&&data?.echo_req?.contract_id==null;
 const retire=()=>{
  if(state.users||!state.closing||state.forgetting)return;
  if(state.id&&identity()&&api.connection===socket&&socket.readyState===1){
   const id=state.id;state.forgetting=true;
   // If forget fails, retain the state and avoid repeated stream creation
   // until the socket closes. The old stream remains read-only.
   Promise.resolve().then(()=>forget(id,()=>identity()&&api.connection===socket&&socket.readyState===1)).then(reply=>{
    if(reply?.forget===1||reply?.forget===true)cleanup();else state.status='cleanup-unverified';
   }).catch(()=>{state.status='cleanup-unverified';});
  }else if(state.status==='rejected'||state.status==='disconnected')cleanup();
  // An ambiguous setup response could arrive late. Keep only this correlated
  // listener until it arrives or the socket closes. Do not issue another setup.
 };
 const accept=data=>{
  if(state.forgetting||!ownsReply(data))return;
  if(data.error){if(!state.id){state.status='rejected';retire();}return;}
  const id=data?.subscription?.id;
  if(typeof id==='string'&&id.length>0&&id.length<=256&&!state.id){state.id=id;state.status='active';retire();}
 };
 state.close=retire;
 try{state.subscription=api.onMessage().subscribe(e=>accept(e?.data||e));}
 catch{state.status='rejected';state.ready=Promise.resolve();return handle(state);}
 // A stream may have no initial open contract. Bounded setup waits, while
 // the listener remains able to recognize a late correlated response.
 state.ready=Promise.resolve().then(()=>request({proposal_open_contract:1,subscribe:1},state.requestId,()=>!state.closing&&identity()&&api.connection===socket&&socket.readyState===1))
  .then(data=>{accept(data);if(state.status==='opening')state.status='awaiting-stream';})
  .catch(e=>{if(state.status==='opening')state.status=e?.bulkRequest?.kind==='api_rejected'||e?.bulkRequest?.dispatched===false?'rejected':'awaiting-stream';retire();});
 return handle(state);
 function handle(s){
  let released=false;
  return {ready:s.ready??Promise.resolve(),status:()=>s.status,close(){if(released)return;released=true;if(--s.users===0){s.closing=true;s.close?.();}}};
 }
}
