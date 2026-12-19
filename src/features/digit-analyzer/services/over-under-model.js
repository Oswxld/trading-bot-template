// Uncalibrated estimates, not verified future probabilities.
export const CONTRACTS=Object.freeze([
 ...Array.from({length:9},(_,barrier)=>({key:'over:'+barrier,side:'Over',type:'DIGITOVER',barrier,baseline:(9-barrier)/10})),
 ...Array.from({length:9},(_,i)=>({key:'under:'+(i+1),side:'Under',type:'DIGITUNDER',barrier:i+1,baseline:(i+1)/10}))
]);
export const MATCH_CONTRACTS=Object.freeze([
 ...Array.from({length:10},(_,barrier)=>({key:'match:'+barrier,side:'Matches',type:'DIGITMATCH',barrier,baseline:.1})),
 ...Array.from({length:10},(_,barrier)=>({key:'differ:'+barrier,side:'Differs',type:'DIGITDIFF',barrier,baseline:.9}))
]);
export const MODES=[['smart','Smart Auto'],['probability','Probability Priority'],['roi','ROI Priority'],['balanced','Balanced'],['manual','Manual Barrier'],['observe','Observation Only']];
export const validStake=s=>Number.isFinite(s)&&s>0&&s<=1000;
const hist=(t,prior)=>{const a=Array(10).fill(prior/10);for(const x of t)a[x.digit]++;return a.map(x=>x/(t.length+prior));};
const sum=(a,c)=>a.reduce((s,v,i)=>s+((c.type==='DIGITOVER'?i>c.barrier:c.type==='DIGITUNDER'?i<c.barrier:c.type==='DIGITMATCH'?i===c.barrier:c.type==='DIGITEVEN'?i%2===0:c.type==='DIGITODD'?i%2===1:i!==c.barrier)?v:0),0);
/** @param {readonly {key:string,side:string,type:string,barrier:number|null,baseline:number}[]} contracts */
export function estimate(symbol,ticks,contracts=CONTRACTS){
 if(!/^[A-Za-z0-9_]{2,30}$/.test(symbol)||!Array.isArray(ticks))return null;
 const ids=new Set();let epoch=0;
 for(const t of ticks){
  if(!t||typeof t.id!=='string'||(!t.id.startsWith(symbol+':')&&!t.id.startsWith('history:'+symbol+':'))||ids.has(t.id)||!Number.isSafeInteger(t.epoch)||t.epoch<=0||t.epoch<epoch||!Number.isInteger(t.digit)||t.digit<0||t.digit>9||typeof t.quote!=='string'||! /^-?\d+(?:\.\d+)?$/.test(t.quote)||Number(t.quote.slice(-1))!==t.digit)return null;
  ids.add(t.id);epoch=t.epoch;
 }
 if(ticks.length<100)return null;
 const all=ticks.slice(-1000),mid=all.slice(-500),short=all.slice(-100),entry=all.at(-1).digit;
 const transitions=all.slice(1).filter((_,i)=>all[i].digit===entry);
 const a=hist(all,100),b=hist(mid,100),c=hist(short,100),d=hist(transitions,100);
 const weight=.15*transitions.length/(transitions.length+50);
 const distribution=a.map((v,i)=>.55*v+.20*b[i]+(.25-weight)*c[i]+weight*d[i]);
 const observed=hist(all,0),recent=hist(short,0),medium=hist(mid,0);
 const rows=contracts.map(c=>{
  const p=sum(distribution,c),o=sum(observed,c);
  const uncertainty=Math.min(1,1.645*Math.sqrt(p*(1-p)/Math.min(all.length,500))+.25*Math.max(Math.abs(sum(recent,c)-o),Math.abs(sum(medium,c)-o)));
  return {...c,p,observed:o,uncertainty,lower:Math.max(0,p-uncertainty)};
 });
 return {symbol,tickId:all.at(-1).id,sampleSize:all.length,transitionCount:transitions.length,distribution,rows};
}
export const ROI_FILTERS=[['off','Disabled'],['positive','Positive ROI only'],['conservative','Conservative'],['custom','Custom minimum ROI']];
export const MODE_REASONS={smart:'Highest conservative risk-adjusted return',probability:'Highest estimated probability (ROI breaks ties)',roi:'Highest estimated ROI',balanced:'Best probability, ROI and risk balance',manual:'User-selected barrier',observe:'Observation only'};
export const defaultRoiFilter=(accountMode,mode)=>accountMode==='demo'?'off':mode==='smart'?'conservative':'positive';
export const validRoiFilter=(filter,minRoi)=>ROI_FILTERS.some(([key])=>key===filter)&&(filter!=='custom'||(Number.isFinite(minRoi)&&minRoi>=-1&&minRoi<=10));
export function rank(model,quotes,{mode='smart',manualKey='over:2',min=0,stake,roiFilter='off',minRoi=0,now=Date.now()}={}){
 if(!model)return [];
 return model.rows.map(c=>{
  const q=quotes[c.key],valid=q&&q.symbol===model.symbol&&q.key===c.key&&q.stake===stake&&now>=q.at&&now-q.at<=90000&&Number.isFinite(q.ask)&&q.ask>0&&q.ask<=stake&&Number.isFinite(q.payout)&&q.payout>q.ask;
  const roi=valid?c.p*q.payout/q.ask-1:null,conservative=valid?c.lower*q.payout/q.ask-1:null,variance=valid?c.p*(1-c.p)*(q.payout/q.ask)**2:null;
  const risk=valid?conservative-.025*Math.sqrt(variance):null;
  const reasons=[];
  if(!valid)reasons.push('No valid fresh payout');
  if(mode==='observe')reasons.push('Observation only');
  if(mode==='manual'&&c.key!==manualKey)reasons.push('Not the selected barrier');
  if(!Number.isFinite(min)||min<0||min>1||c.p<min)reasons.push('Below minimum probability');
  if(!validRoiFilter(roiFilter,minRoi))reasons.push('Invalid ROI filter');
  else if(valid){
   if(roiFilter==='positive'&&roi<=0)reasons.push('Estimated ROI not positive');
   if(roiFilter==='conservative'&&(roi<=0||risk<=0))reasons.push('Risk-adjusted ROI not positive');
   if(roiFilter==='custom'&&roi<minRoi)reasons.push('Below custom ROI minimum');
  }
  const eligible=reasons.length===0;
  const score=!valid?-Infinity:mode==='probability'?c.p:mode==='roi'||mode==='manual'?roi:mode==='balanced'?roi+.10*c.p-.10*Math.sqrt(variance):risk;
  return {...c,quote:valid?q:null,roi,conservative,risk,variance,breakEven:valid?q.ask/q.payout:null,eligible,reasons,score};
 }).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.score-a.score||(mode==='probability'?(b.roi??-Infinity)-(a.roi??-Infinity):b.p-a.p)||b.p-a.p||a.key.localeCompare(b.key));
}

// Deriv time is integer Unix seconds. Anchor it to the monotonic browser clock,
// not Date.now(), so a device clock offset or correction cannot reject live ticks.
export function makeBrokerClock(epoch,before,after){
 if(!Number.isSafeInteger(epoch)||epoch<=0||!Number.isFinite(before)||!Number.isFinite(after)||after<before||after-before>2000)return null;
 return {epochMs:epoch*1000+500,at:(before+after)/2,uncertainty:500+(after-before)/2};
}
export function brokerTickAge(clock,tick,now){
 if(!clock||!Number.isFinite(now)||!Number.isSafeInteger(tick?.epoch)||tick.epoch<=0||now<clock.at)return NaN;
 return clock.epochMs+(now-clock.at)-tick.epoch*1000;
}
export function isFreshBrokerTick(clock,tick,now){
 const age=brokerTickAge(clock,tick,now);
 return Number.isFinite(age)&&age>=-Math.max(1000,clock.uncertainty)&&age<=5000;
}
