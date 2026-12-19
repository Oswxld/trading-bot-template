import {contracts,pairs,needsDigit} from './rules.mjs';
import {setupDigitAllowed} from './trade-setup-model.mjs';

export function executionSummary(config){
    if(!config.concurrent)return 'Sequential · 1 contract at a time';
    const n=Number(config.open);
    return Number.isInteger(n)&&n>=2&&n<=10?'Concurrent · '+n+' open / pending':'Concurrent · Check contract limit';
}
export function alternationSummary(config){
    if(config.alternate==='none')return 'Off';
    const mode=config.alternate==='every'?'After every trade':'After a loss';
    const label=contracts[config.type],paired=contracts[pairs[config.type]];
    if(!label||!paired)return mode;
    return mode+' · '+label+' ↔ '+paired;
}
export function alternationBarrierValid(config){
    return config.alternate==='none'||!needsDigit(config.type)||setupDigitAllowed(config.type,config.digit,config.alternate);
}
