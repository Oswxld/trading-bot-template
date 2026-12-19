export const STAKE_METHODS=Object.freeze([
    {key:'fixed',label:'Fixed stake',description:'Maintain the configured starting stake.'},
    {key:'martingale',label:'Martingale',description:'Multiply the stake after a loss.'},
    {key:'dalembert',label:"D'Alembert",description:'Increase by a fixed step after a loss; decrease after a non-loss, never below starting stake.'},
    {key:'paroli',label:'Paroli',description:'Multiply the stake after a win; return to starting stake after a non-win.'},
]);
export function stakeParameter(method){
    return method==='martingale'||method==='paroli'?'multiplier':method==='dalembert'?'step':null;
}
const positive=value=>typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value))&&Number(value)>0;
export function stakeSizingSummary(config,money){
    const method=STAKE_METHODS.find(item=>item.key===config.method);
    if(!method)return 'Choose stake sizing';
    const param=stakeParameter(config.method);
    if(!positive(config.stake)||!/^\d+(?:\.\d{1,8})?$/.test(config.stake))return method.label+' · Check starting stake';
    if(param==='multiplier')return method.label+' · '+(positive(config.multiplier)&&Number(config.multiplier)>=1.00000001?'×'+config.multiplier:'Check multiplier');
    if(param==='step')return method.label+' · '+(positive(config.step)&&Number(config.step)>=.00000001?'Step '+money(config.step):'Check stake step');
    return method.label+' · '+money(config.stake);
}
