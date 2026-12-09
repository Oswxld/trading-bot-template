// The transition model is descriptive; smoothing toward uniform digits limits
// the influence of small samples. These are not calibrated future probabilities.
export const NEXT_DIGIT_MODES = ['matches','differs','auto'];
export const nextDigitTypes = mode => mode==='matches'?['DIGITMATCH']:mode==='differs'?['DIGITDIFF']:mode==='auto'?['DIGITMATCH','DIGITDIFF']:[];
export const nextDigitLabel = type => type==='DIGITDIFF'?'Differs':type==='DIGITMATCH'?'Matches':'Selecting contract';
export function nextDigitCandidates(prediction,mode){
 if(prediction?.status!=='ready'||!NEXT_DIGIT_MODES.includes(mode)||!Number.isInteger(prediction.nextDigit)||prediction.nextDigit<0||prediction.nextDigit>9)return [];
 if(mode==='matches')return [{contractType:'DIGITMATCH',digit:prediction.nextDigit}];
 const candidates=prediction.candidates,total=prediction.transitionCount;
 if(!Array.isArray(candidates)||candidates.length!==10||!Number.isInteger(total)||total<10||
   candidates.some(c=>!Number.isInteger(c.digit)||c.digit<0||c.digit>9||!Number.isInteger(c.count)||c.count<0)||
   new Set(candidates.map(c=>c.digit)).size!==10||candidates.reduce((a,c)=>a+c.count,0)!==total)return [];
 const ranked=[...candidates].sort((a,b)=>b.count-a.count||a.digit-b.digit);
 const most=ranked[0],least=[...ranked].sort((a,b)=>a.count-b.count||a.digit-b.digit)[0];
 const probability=c=>(c.count+10)/(total+100);
 const differs={contractType:'DIGITDIFF',digit:least.digit,p:1-probability(least)};
 if(mode==='differs')return [differs];
 return [{contractType:'DIGITMATCH',digit:most.digit,p:probability(most)},differs];
}
// Compare both freshly quoted candidates by estimated net ROI per unit stake,
// not raw probability (which would almost always favor Differs).
export function chooseNextDigitQuote(quotes){
 if(!Array.isArray(quotes)||quotes.length!==2)return null;
 if(quotes.some(q=>!['DIGITMATCH','DIGITDIFF'].includes(q.contractType)||!Number.isFinite(q.p)||q.p<0||q.p>1||
   !q.id||!Number.isFinite(q.ask)||q.ask<=0||!Number.isFinite(q.payout)||q.payout<=q.ask)||
   new Set(quotes.map(q=>q.contractType)).size!==2)return null;
 return quotes.map(q=>({...q,roi:q.p*q.payout/q.ask-1})).sort((a,b)=>b.roi-a.roi||b.p-a.p||a.contractType.localeCompare(b.contractType))[0];
}
