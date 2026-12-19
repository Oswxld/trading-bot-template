import {BULK_CONTRACTS,validBulkDigit,isIntegerIn} from './bulk-config';
const digitTypes=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
export function setupContractOptions(available){
    return BULK_CONTRACTS.map(([type,label])=>({type,label,available:!available||available.has(type)}));
}
export function setupPrediction(type,prediction){
    if(!digitTypes.has(type))return null;
    const valid=isIntegerIn(prediction,0,9)&&validBulkDigit(type,Number(prediction));
    return {valid,hint:type==='DIGITOVER'?'0–8 valid for Over':type==='DIGITUNDER'?'1–9 valid for Under':'0–9',
        digits:Array.from({length:10},(_,digit)=>({digit,available:validBulkDigit(type,digit),selected:valid&&Number(prediction)===digit}))};
}
