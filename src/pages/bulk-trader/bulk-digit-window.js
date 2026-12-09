// Bulk-only rolling analytics; no account mutations, proposals, or buys.
export const ANALYSIS_PRESETS = [50,100,200,250,500,1000,2000,5000];
export function validSampleSize(value) { return Number.isInteger(Number(value)) && Number(value)>=10 && Number(value)<=5000; }

export function normalizeObservation(price,epoch,precision) {
    if (!(typeof price==='number'||(typeof price==='string'&&/^-?\d+(?:\.\d+)?$/.test(price))) ||
        !Number.isFinite(Number(price)) || Math.abs(Number(price))>=1e21 ||
        !Number.isSafeInteger(epoch)||epoch<=0||!Number.isInteger(precision)||precision<0||precision>12) return null;
    const quote=Number(price).toFixed(precision);
    return {quote,epoch,digit:Number(quote.slice(-1))};
}

export function normalizeBulkHistory(data,count) {
    const {prices,times}=data.history||{};
    if(!Array.isArray(prices)||!Array.isArray(times)||prices.length!==times.length||prices.length>count||
        !Number.isInteger(data.pip_size)||data.pip_size<0||data.pip_size>12) throw Error('Invalid market history or missing precision.');
    let previous=0;
    return prices.map((price,index)=>{
        const tick=normalizeObservation(price,times[index],data.pip_size);
        if(!tick||tick.epoch<previous) throw Error('Malformed or out-of-order historical tick.');
        previous=tick.epoch;
        return tick;
    });
}

export function reconcileBulkHistory(history,buffer) {
    if(!history.length) return buffer.slice();
    const latest=history[history.length-1];
    let bestLength=0,bestEnd=-1;
    for(let end=0;end<buffer.length;end++){
        let length=0;
        while(length<history.length&&length<=end){
            const a=history[history.length-1-length],b=buffer[end-length];
            if(a.epoch!==b.epoch||a.quote!==b.quote) break;
            length++;
        }
        if(length>bestLength||(length===bestLength&&length>0)){bestLength=length;bestEnd=end;}
    }
    const unseen=bestEnd>=0?buffer.slice(bestEnd+1).filter(t=>t.epoch>=latest.epoch):buffer.filter(t=>t.epoch>latest.epoch);
    return [...history,...unseen];
}

export function createBulkDigitWindow(size) {
    if(!validSampleSize(size)) throw Error('Analysis ticks must be 10–5,000.');
    size=Number(size);
    let ring=new Array(size),head=0,length=0,counts=Array(10).fill(0);
    const append=t=>{
        if(!t||!Number.isInteger(t.digit)||t.digit<0||t.digit>9) return false;
        const last=length?ring[(head+length-1)%size]:null;
        if(last&&t.epoch<last.epoch) return false;
        if(length===size){counts[ring[head].digit]--;ring[head]=t;head=(head+1)%size;}
        else {ring[(head+length)%size]=t;length++;}
        counts[t.digit]++;
        return true;
    };
    return {
        append,
        replace(rows){ring=new Array(size);head=0;length=0;counts=Array(10).fill(0);rows.slice(-size).forEach(append);},
        snapshot(){
            const recent=Array.from({length:Math.min(30,length)},(_,i)=>ring[(head+length-Math.min(30,length)+i)%size].digit);
            const ranked=counts.map((n,d)=>({n,d})).sort((a,b)=>b.n-a.n||a.d-b.d).map(x=>x.d);
            const topThree=length?ranked.slice(0,3):[];
            const lowest=length?ranked[9]:null;
            const even=counts.reduce((sum,n,d)=>sum+(d%2===0?n:0),0);
            const low=counts.slice(0,5).reduce((sum,n)=>sum+n,0);
            const latest=length?ring[(head+length-1)%size]:null;
            return {counts:counts.slice(),sampleCount:length,topThree,lowest,recent,lastDigit:latest?.digit??null,
                currentPrice:latest?.quote??'—',even,odd:length-even,low,high:length-low};
        }
    };
}
