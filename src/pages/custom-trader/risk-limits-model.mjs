const valid=(value,min,max=Infinity,integer=false)=>value!==''&&value!=null&&Number.isFinite(Number(value))&&Number(value)>=min&&Number(value)<=max&&(!integer||Number.isInteger(Number(value)));
export function riskLimitsSummary(config,money){
    const parts=[];
    for(const [key,label] of [['take','TP'],['loss','SL'],['maxStake','Max stake']]){
        if(config[key]==='')continue;
        const ok=valid(config[key],.00000001)&&(key!=='maxStake'||Number(config[key])>=Number(config.stake));
        parts.push(ok?label+' '+money(config[key]):'Check '+label);
    }
    parts.push(valid(config.limit,1,2000,true)?'Max '+config.limit+' trades':'Check trade limit');
    if(config.minutes!=='')parts.push(valid(config.minutes,1/60,35791)?config.minutes+' min':'Check time limit');
    if(config.trailing)parts.push(valid(config.activation,.00000001)&&valid(config.drop,.00000001)?'Trailing on · '+money(config.activation)+' / '+money(config.drop):'Check trailing limits');
    return parts.join(' · ');
}
export function trailingStatus(config,state,running){
    if(!running||!config.trailing)return null;
    if(typeof state.trail==='number'&&Number.isFinite(state.trail))return {active:true,threshold:state.trail};
    return {active:false,threshold:null};
}
