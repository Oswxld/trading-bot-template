export const defaultTradeSettings = Object.freeze({amount:'1.00',duration:'1',unit:'t',digit:5});
export const durationUnits = family => family==='rise' ? ['t','m'] : ['t'];
export const normalizeSettingsForFamily = (settings,family) =>
    durationUnits(family).includes(settings.unit)?settings:{...settings,unit:'t',duration:'1'};

// Local input checks only; the execution layer must also verify broker limits.
export function settingsError(settings,family){
    const amount=Number(settings.amount),duration=Number(settings.duration);
    if(!settings.amount.trim()||!Number.isFinite(amount)||amount<=0)return 'Enter a positive stake.';
    if(!Number.isSafeInteger(duration)||duration<1)return 'Enter a positive whole-number duration.';
    if(!durationUnits(family).includes(settings.unit))return 'Select an available duration unit.';
    if(['matches','over'].includes(family)&&(!Number.isInteger(settings.digit)||settings.digit<0||settings.digit>9))return 'Select a digit from 0 to 9.';
    return '';
}
export function actionAvailable(family,action,digit){
    return family!=='over'||(action==='Over'?digit<9:action==='Under'?digit>0:false);
}
export function adjustedAmount(value,delta){
    const number=Number(value);
    const next=Math.round(((Number.isFinite(number)&&number>0?number:0)+delta)*100)/100;
    return Math.max(.01,next).toFixed(2);
}
