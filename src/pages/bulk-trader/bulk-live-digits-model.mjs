// Display the observed rolling window; no trading or prediction logic.
export function observedPercent(count,total){
    return Number.isFinite(count)&&Number.isFinite(total)&&total>0?Math.max(0,Math.min(100,100*count/total)):null;
}
export const formatFrequency=(count,total)=>{const p=observedPercent(count,total);return p===null?'—':p.toFixed(1)+'%';};
export function digitCircleModels({counts,sampleCount,topThree,lowest,lastDigit,status}){
    const hasData=sampleCount>0;
    return Array.from({length:10},(_,digit)=>{
        const count=counts[digit]??0;
        const rank=!hasData?'':topThree[0]===digit?'top':topThree[1]===digit?'second':topThree[2]===digit?'third':lowest===digit?'least':'';
        const percent=observedPercent(count,sampleCount);
        return {digit,count,rank,percent,frequency:formatFrequency(count,sampleCount),latest:hasData&&digit===lastDigit,
            live:status==='Live'};
    });
}
