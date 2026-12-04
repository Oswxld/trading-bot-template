// Uncalibrated estimates, not verified future probabilities.
export const CONTRACTS=Object.freeze([
 ...Array.from({length:9},(_,barrier)=>({key:'over:'+barrier,side:'Over',type:'DIGITOVER',barrier,baseline:(9-barrier)/10})),
 ...Array.from({length:9},(_,i)=>({key:'under:'+(i+1),side:'Under',type:'DIGITUNDER',barrier:i+1,baseline:(i+1)/10}))
]);
export const MODES=[['smart','Smart Auto'],['probability','Probability Priority'],['roi','ROI Priority'],['balanced','Balanced'],['manual','Manual Barrier'],['observe','Observation Only']];
export const validStake=s=>Number.isFinite(s)&&s>0&&s<=1000;
const hist=(t,prior)=>{const a=Array(10).fill(prior/10);for(const x of t)a[x.digit]++;return a.map(x=>x/(t.length+prior));};
const sum=(a,c)=>a.reduce((s,v,i)=>s+((c.side==='Over'?i>c.barrier:i<c.barrier)?v:0),0);
export function estimate(symbol,ticks){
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
 const rows=CONTRACTS.map(c=>{
  const p=sum(distribution,c),o=sum(observed,c);
  const uncertainty=Math.min(1,1.645*Math.sqrt(p*(1-p)/Math.min(all.length,500))+.25*Math.max(Math.abs(sum(recent,c)-o),Math.abs(sum(medium,c)-o)));
  return {...c,p,observed:o,uncertainty,lower:Math.max(0,p-uncertainty)};
 });
 return {symbol,tickId:all.at(-1).id,sampleSize:all.length,transitionCount:transitions.length,distribution,rows};
}
export function rank(model,quotes,{mode='smart',manualKey='over:2',min=0,stake,now=Date.now()}={}){
 if(!model)return [];
 return model.rows.map(c=>{
  const q=quotes[c.key],valid=q&&q.symbol===model.symbol&&q.key===c.key&&q.stake===stake&&now>=q.at&&now-q.at<=90000&&Number.isFinite(q.ask)&&q.ask>0&&q.ask<=stake&&Number.isFinite(q.payout)&&q.payout>q.ask;
  const roi=valid?c.p*q.payout/q.ask-1:null,conservative=valid?c.lower*q.payout/q.ask-1:null,variance=valid?c.p*(1-c.p)*(q.payout/q.ask)**2:null;
  const risk=valid?conservative-.025*Math.sqrt(variance):null;
  const eligible=!!valid&&mode!=='observe'&&c.p>=min&&roi>0&&(mode!=='smart'||risk>0)&&(mode!=='manual'||c.key===manualKey);
  const score=!valid?-Infinity:mode==='probability'?c.p:mode==='roi'||mode==='manual'?roi:mode==='balanced'?roi-.10*Math.sqrt(variance):risk;
  return {...c,quote:valid?q:null,roi,conservative,breakEven:valid?q.ask/q.payout:null,eligible,score};
 }).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.score-a.score||b.p-a.p||a.key.localeCompare(b.key));
}
