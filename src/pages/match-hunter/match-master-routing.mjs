// One round is three independent direct tick contracts, not an atomic basket.
// Prepare all operation IDs before any broker I/O or reservation.
export const MATCH_MASTER_REQUESTS_PER_ORDER=2;
export const matchPurchaseSlots=(route,slots)=>route?.kind==='server'?slots*MATCH_MASTER_REQUESTS_PER_ORDER:slots;
const stale=()=>Object.assign(Error('Entry expired or server request budget unavailable. No purchase sent.'),{staleSignal:true});
const positiveId=id=>typeof id==='string'&&/^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id));
const minor=value=>typeof value==='number'&&Number.isSafeInteger(Math.round(value*100))&&Math.abs(value*100-Math.round(value*100))<1e-6?Math.round(value*100):null;

export function prepareMatchMasterRound({route,symbol,digits,stake,tick,allowed,reserve,createId=()=>crypto.randomUUID()}){
 if(!route?.isCurrent())throw Error('Match Hunter purchase route unavailable. No purchase sent.');
 if(route.kind==='direct')return null;
 if(route.kind!=='server'||! /^(?:R_\d+|1HZ\d+V)$/.test(symbol)||!tick?.id?.startsWith(symbol+':')||
   !Number.isSafeInteger(tick.epoch)||tick.epoch<1||digits.length!==3||new Set(digits).size!==3||
   digits.some(d=>!Number.isInteger(d)||d<0||d>9)||!Number.isSafeInteger(stake)||stake<=0)throw Error('Invalid master Match Hunter round. No purchase sent.');
 if(!allowed())throw stale();
 let started=false,armed=false;
 const orders=digits.map(digit=>{
  const operationId=createId(),payload={buy:'1',price:stake/100,parameters:{amount:stake/100,basis:'stake',currency:'USD',
   contract_type:'DIGITMATCH',duration:1,duration_unit:'t',underlying_symbol:symbol,barrier:String(digit)}};
  const send=route.prepare(payload,operationId,undefined,{entry:{tickEpoch:tick.epoch},payoutReceipt:true});
  let attempted=false;
  return Object.freeze({digit,operationId,send:async()=>{
   if(attempted)throw Error('Master purchase already attempted.');
   attempted=true;
   if(!armed||!allowed()||!route.isCurrent())throw stale();
   const b=(await send())?.buy,id=b?.contract_id;
   if(!positiveId(id))throw Error('Master purchase ID not verified.');
   const price=minor(b.buy_price),payout=minor(b.payout);
   if(price!==stake||payout===null||payout<=stake)throw Object.assign(Error('Master buy payout or price was not confirmed.'),{contractId:id});
   return {id,price,payout};
  }});
 });
 if(new Set(orders.map(o=>o.operationId)).size!==3)throw Error('Duplicate master operation IDs. No purchase sent.');
 return Object.freeze({orders:Object.freeze(orders),start(){
  if(started)throw Error('Master wave already attempted.');
  started=true;
  if(!allowed()||!route.isCurrent())throw stale();
  let reserved=false;
  try{reserved=reserve(matchPurchaseSlots(route,3));}catch{throw stale();}
  if(!reserved)throw stale();
  armed=true;
 }});
}
