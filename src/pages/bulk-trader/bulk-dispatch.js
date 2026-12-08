// Pure quote and shortcut helpers. Display quotes are not purchase authorizations.
export function shortcuts(digit){
    const n=Number(digit);
    return [['over-selected','DIGITOVER',n],['under-selected','DIGITUNDER',n],['under-8','DIGITUNDER',8],['over-3','DIGITOVER',3],['under-7','DIGITUNDER',7],['over-2','DIGITOVER',2]].map(([id,type,barrier])=>({id,type,digit:barrier,label:(type==='DIGITOVER'?'Over ':'Under ')+barrier,key:type+':'+barrier,valid:Number.isInteger(barrier)&&barrier>=0&&barrier<=9&&(type==='DIGITOVER'?barrier<9:barrier>0)}));
}

export function makeProposal({market,stake,durationTicks,currency,contractType,digit},subscribe=false){
    const request={proposal:1,amount:Number(stake),basis:'stake',contract_type:contractType,currency,duration:Number(durationTicks),duration_unit:'t',underlying_symbol:market};
    if(['DIGITDIFF','DIGITMATCH','DIGITOVER','DIGITUNDER'].includes(contractType))request.barrier=String(digit);
    if(subscribe)request.subscribe=1;
    return request;
}

// Direct, single-account purchase with the configured stake as maximum price.
export function makeDirectBuy(config){
    const {proposal, ...parameters}=makeProposal(config);
    if(!Number.isFinite(parameters.amount)||parameters.amount<=0||!Number.isInteger(parameters.duration)||parameters.duration<1||
        !['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','DIGITEVEN','DIGITODD','CALL','PUT'].includes(parameters.contract_type))throw Error('Invalid direct buy parameters.');
    return {buy:'1',price:parameters.amount,parameters};
}

export function parsePayoutQuote(response,requestedStake,now=Date.now()){
    const proposal=response?.proposal;
    const price=Number(proposal?.ask_price),payout=Number(proposal?.payout);
    if(!proposal?.id||!Number.isFinite(price)||price<=0||!Number.isFinite(payout)||payout<=0||!Number.isFinite(Number(requestedStake))||Number(requestedStake)<=0||Math.abs(price-Number(requestedStake))>Math.max(1e-8,Number(requestedStake)*1e-9))return null;
    const multiplier=payout/price;
    return Number.isFinite(multiplier)?{multiplier,price,payout,quotedAt:now}:null;
}

export function uniqueShortcuts(items){return [...new Map(items.filter(item=>item.valid).map(item=>[item.key,item])).values()];}

export function quoteFresh(quote,now=Date.now()){return !!quote&&Number.isFinite(quote.quotedAt)&&now>=quote.quotedAt&&now-quote.quotedAt<45000;}

export function hasDisplayBudget(budget){
    return Number.isFinite(budget?.minuteUsed)&&Number.isFinite(budget?.minuteLimit)&&
        Number.isFinite(budget?.hourUsed)&&Number.isFinite(budget?.hourLimit)&&
        budget.minuteUsed+6<=budget.minuteLimit-12&&budget.hourUsed+6<=budget.hourLimit-12&&
        !(budget.backoffRemainingMs>0);
}
