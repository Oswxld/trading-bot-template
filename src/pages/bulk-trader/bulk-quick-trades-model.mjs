import {validBulkDigit} from './bulk-config';
export function quickDigitOptions({type,prediction,locked,valid,availableContracts}){
    return Array.from({length:10},(_,digit)=>({digit,selected:Number(prediction)===digit,
        disabled:locked||!valid||!validBulkDigit(type,digit)||!!(availableContracts&&!availableContracts.has(type))}));
}
export function quickShortcutOptions({items,quotes,locked,valid,availableContracts}){
    return items.map(item=>{
        const offered=!availableContracts||availableContracts.has(item.type);
        const quote=quotes[item.key];
        return {...item,disabled:locked||!valid||!item.valid||!offered,
            payout:item.valid&&offered&&Number.isFinite(quote?.multiplier)&&quote.multiplier>0?quote.multiplier.toFixed(2)+'×':'—'};
    });
}
