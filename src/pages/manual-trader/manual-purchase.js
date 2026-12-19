import {requestBulkApi} from '../bulk-trader/bulk-api-request';
import {acquireBulkRun,releaseBulkRun,classifyBulkFailure} from '../bulk-trader/bulk-request-safety';
import {makePendingBulkRecord} from '../bulk-trader/bulk-trade-records';
import {initialSettlementCheckMs,mergeContractSettlement} from '../bulk-trader/bulk-contract-monitor';
import {createCustomSettlementObserver} from '../custom-trader/settlement-observer';
import {contractFamily} from './contract-families';
import {settingsError,actionAvailable} from './trade-settings';

const types={even:['DIGITEVEN','DIGITODD'],matches:['DIGITMATCH','DIGITDIFF'],over:['DIGITOVER','DIGITUNDER'],rise:['CALL','PUT']};
let requestId=820000000+Math.floor(Math.random()*1000000);
const unresolved=row=>['buying','open','unconfirmed'].includes(row.status);

export function makeManualOrder({family,action,market,currency,settings}){
    const selected=contractFamily(family);
    if(selected.id!==family||!types[family])throw Error('Contract family is not supported.');
    const index=selected.actions.indexOf(action);
    if(index<0||!actionAvailable(family,action,settings.digit))throw Error('Invalid contract action or barrier.');
    const invalid=settingsError(settings,family);
    if(invalid)throw Error(invalid);
    if(typeof market!=='string'||!market.trim()||typeof currency!=='string'||!currency.trim())throw Error('Market or account currency unavailable.');
    const amount=Number(settings.amount),duration=Number(settings.duration);
    // Keep the expected duration representable for settlement scheduling.
    if(duration*(settings.unit==='m'?60000:2000)>2147483647)throw Error('Duration is too long.');
    const prediction=['matches','over'].includes(family)?settings.digit:null;
    const parameters={amount,basis:'stake',contract_type:types[family][index],currency,duration,duration_unit:settings.unit,underlying_symbol:market};
    if(prediction!==null)parameters.barrier=String(prediction);
    return {payload:{buy:'1',price:amount,parameters},prediction,label:action};
}

// Purchase-only mode is retained for isolated tests. UI callers must use
// executeManualTrade to keep the account lock until verified settlement.
export async function purchaseManualContract({api,accountId,currency,market,family,action,settings,identitySafe,simulated=false,records,save,localId,onThrottle,monitorSettlement=false,onEvent=()=>{},canPurchase=()=>true,resolvePurchaseRoute}){
    const order=makeManualOrder({family,action,market,currency,settings});
    const socket=api?.connection;
    const eligible=()=>Boolean(accountId&&socket?.readyState===1&&api.connection===socket&&identitySafe());
    if(!eligible())throw Error('The selected Deriv account is not connected or verified.');
    if(!Array.isArray(records)||records.some(unresolved))throw Error('Resolve outstanding trades before placing another purchase.');
    if(typeof save!=='function'||!localId||records.some(row=>row.localId===localId))throw Error('A unique durable trade record is required.');
    if(!acquireBulkRun(accountId))throw Error('Another trader is running on this account.');
    let row={...makePendingBulkRecord({localId,number:records.length+1,symbol:market,contractType:order.label,prediction:order.prediction}),currency,duration:order.payload.parameters.duration,durationUnit:settings.unit,accountId,simulated};
    let phase='prepare',quoteSubscription,observer,watchdog,route;
    const log=message=>{try{onEvent(message);}catch{/* presentation must not affect execution */}};
    const purchaseEligible=()=>eligible()&&canPurchase()&&(!route||route.isCurrent());
    const request=(payload)=>requestBulkApi({api,payload,reqId:++requestId,canSend:purchaseEligible,timeout:12000,immediateOnly:true,onThrottle});
    try{
        let serverBuy;
        if(resolvePurchaseRoute){
            if(simulated)throw Error('Server routing is unavailable in simulated sessions.');
            route=await resolvePurchaseRoute({canSend:()=>eligible()&&canPurchase()});
            if(!route||!['direct','server'].includes(route.kind)||typeof route.isCurrent!=='function'||!purchaseEligible())throw Error('Demo purchase route unavailable. No purchase sent.');
            if(route.kind==='server'){
                if(typeof route.prepare!=='function')throw Error('Server demo purchase route unavailable.');
                serverBuy=route.prepare(order.payload,localId);
                if(typeof serverBuy!=='function')throw Error('Server demo purchase route unavailable.');
            }
        }
        if(monitorSettlement){
            observer=createCustomSettlementObserver({api,identitySafe:eligible,request:(payload,canSend)=>requestBulkApi({api,payload,reqId:++requestId,canSend,timeout:12000})});
        }
        let payload=order.payload;
        if(simulated){
            phase='proposal';
            const quote=await request({proposal:1,...payload.parameters,subscribe:1});
            quoteSubscription=quote?.subscription?.id;
            const price=Number(quote?.proposal?.ask_price);
            if(!quote?.proposal?.id||!(price>0&&price<=payload.price))throw Error('Invalid simulated purchase quote.');
            payload={buy:quote.proposal.id,price};
        }
        row={...row,status:'buying',price:order.payload.price};
        // Persist BEFORE sending: a failed write must not purchase anything.
        save(row);
        phase='buy';
        log('Purchase requested · '+order.label);
        const response=await (route?.kind==='server'?serverBuy():request(payload));
        const contractId=String(response?.buy?.contract_id??'');
        const price=Number(response?.buy?.buy_price);
        if(!eligible()||!/^\d+$/.test(contractId)||!Number.isSafeInteger(Number(contractId))||Number(contractId)<=0||records.some(r=>String(r.contractId)===contractId)||!(price>0&&price<=order.payload.price))throw Error('Purchase confirmation could not be verified.');
        row={...row,contractId,price,status:'open'};
        save(row);
        log('Purchase confirmed · '+contractId);
        if(observer){
            phase='settlement';
            const delay=settings.unit==='m'?Number(settings.duration)*60000:initialSettlementCheckMs(market,settings.duration);
            const deadline=Date.now()+delay+45000;
            watchdog=setInterval(()=>{if(!eligible()||Date.now()>=deadline)observer.dispose();},1000);
            const contract=await observer.waitFor(contractId,delay);
            row=mergeContractSettlement(row,contract);
            if(!['won','lost'].includes(row.status))throw Error('Contract outcome could not be verified.');
            save(row);
            log(row.status.toUpperCase()+' · '+contractId+' · P/L '+row.profit+' '+currency);
        }
        return row;
    }catch(error){
        if(phase==='prepare')throw error;
        const outcome=phase==='settlement'?{status:'unconfirmed',requiresStatementCheck:true}:classifyBulkFailure(error,phase);
        const reason=(error?.message||'Purchase failed.')+(outcome.requiresStatementCheck?' Check your Deriv account statement before buying again.':'');
        row={...row,status:outcome.status,reason};
        try{save(row);}catch{throw Error('Trade records could not be saved. Check the account statement before buying again.');}
        log(outcome.status.toUpperCase()+' · '+reason);
        return row;
    }finally{
        clearInterval(watchdog);
        observer?.dispose();
        if(quoteSubscription&&eligible()){
            try{Promise.resolve(api.send({forget:quoteSubscription})).catch(()=>{});}catch{/* closed transport */}
        }
        releaseBulkRun(accountId);
    }
}

// Production-facing execution entry point; never releases the account lock
// between a confirmed purchase and its verified outcome or uncertainty.
export const executeManualTrade = args => purchaseManualContract({...args,monitorSettlement:true});
