import {contracts,needsDigit} from './rules.mjs';
import {setupDigitAllowed} from './trade-setup-model.mjs';

export function recoverySummary(config){
    if(!config.recovery)return 'Off';
    const name=contracts[config.recoveryType]||'Choose contract';
    const digit=needsDigit(config.recoveryType)?(setupDigitAllowed(config.recoveryType,config.recoveryDigit)?' '+config.recoveryDigit:' · Check digit'):'';
    const count=Number(config.attempts);
    const limit=Number.isInteger(count)&&count>=1&&count<=2000?'Max '+count:'Check attempts';
    const multiplier=config.method==='martingale'&&config.recoveryMultiplier!==''?Number(config.recoveryMultiplier)>=1.00000001&&Number.isFinite(Number(config.recoveryMultiplier))?'×'+config.recoveryMultiplier:'Check multiplier':null;
    return ['On',name+digit,multiplier,limit,config.exit==='win'?'Exit after win':'Recover cycle losses',({stop:'Stop',pause:'Pause',reset:'Reset sequence'})[config.recoveryLimit]].filter(Boolean).join(' · ');
}
// The cursor lane is an indicative candidate, not an aggregate of concurrent positions.
export function describeRecoveryAttempt(telemetry,config,preview,running,stopping,paused){
    if(!running||stopping||paused||!preview?.recovering||!telemetry?.recovering)return null;
    const completed=telemetry.attempts,limit=Number(config.attempts);
    if(!Number.isInteger(completed)||completed<0||!Number.isInteger(limit)||limit<1||completed>=limit)return null;
    return {attempt:completed+1,limit,cycle:Number.isFinite(telemetry.cycle)?telemetry.cycle:null,indicative:!!config.concurrent};
}
