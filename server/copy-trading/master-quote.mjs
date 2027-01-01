// Validate a server-owned replacement quote against the engine's selected
// price, payout and dispatch tick. Browser quote IDs are never bought on a
// different socket. A changed market/quote is a skip, not a direct buy.
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const numeric=v=>typeof v==='number'||(typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v))?Number(v):NaN;
const proposalId=v=>typeof v==='string'&&v!=='1'&&/^[A-Za-z0-9_+/=.-]{1,256}$/.test(v);
const tickWindow=2000,quoteWindow=4000;
export function prepareMasterQuote(evidence,direct,clock=Date.now,requestId=3){
 const payoutBasis=evidence&&Object.hasOwn(evidence,'requestedPayout');
 const duration=direct?.parameters?.duration;
 if(!exact(evidence,['ask','payout','quotedAt','tickEpoch','spot',...(payoutBasis?['requestedPayout']:[])])||
   !Number.isSafeInteger(duration)||duration<1||duration>10||direct?.parameters?.duration_unit!=='t'||
   direct?.parameters?.basis!=='stake'||
   (payoutBasis&&(typeof evidence.requestedPayout!=='number'||evidence.requestedPayout!==evidence.payout||
      evidence.requestedPayout>1000000||Math.round(evidence.requestedPayout*100)/100!==evidence.requestedPayout))||
   typeof evidence.ask!=='number'||evidence.ask!==direct.price||!Number.isFinite(evidence.payout)||evidence.payout<=evidence.ask||
   !Number.isSafeInteger(evidence.quotedAt)||!Number.isSafeInteger(evidence.tickEpoch)||evidence.tickEpoch<1||
   typeof evidence.spot!=='number'||!Number.isFinite(evidence.spot)||evidence.spot<=0)throw Error('MASTER_QUOTE_INVALID');
 const expected=Object.freeze({...evidence});
 // A payout-selected order keeps its original proposal basis and amount.
 // The direct snapshot represents the exact authorized actual spend only.
 const request=Object.freeze({proposal:1,...direct.parameters,
  ...(payoutBasis?{basis:'payout',amount:expected.requestedPayout}:{}),req_id:requestId});
 const fresh=()=>{
  const now=clock();
  return Number.isSafeInteger(now)&&now>=expected.quotedAt&&now-expected.quotedAt<=quoteWindow&&
    now>=expected.tickEpoch*1000&&now-expected.tickEpoch*1000<tickWindow;
 };
 function matches(message){
  const q=message?.proposal,echo=message?.echo_req;
  return fresh()&&message?.msg_type==='proposal'&&!message.error&&message.req_id===request.req_id&&
   exact(echo,Object.keys(request))&&Object.keys(request).every(k=>request[k]===echo[k])&&
   proposalId(q?.id)&&numeric(q.ask_price)===expected.ask&&numeric(q.payout)===expected.payout&&
   q.spot_time===expected.tickEpoch&&numeric(q.spot)===expected.spot&&
   (q.currency===undefined||q.currency===request.currency);
 }
 return Object.freeze({request,expected,fresh,matches});
}
