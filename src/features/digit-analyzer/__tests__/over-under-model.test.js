import {estimate,rank,CONTRACTS,defaultRoiFilter,validRoiFilter,makeBrokerClock,brokerTickAge,isFreshBrokerTick} from '../services/over-under-model';
const ticks=Array.from({length:1000},(_,i)=>({id:'R_100:'+i,epoch:1700000000+i,digit:i%10,quote:'100.'+(i%10)}));
const model=estimate('R_100',ticks);
const quotes=Object.fromEntries(CONTRACTS.map(c=>[c.key,{key:c.key,symbol:'R_100',stake:1,ask:1,payout:1.001,at:1000}]));
test('strict barriers and coherent probabilities',()=>{expect(model.rows).toHaveLength(18);expect(model.distribution.reduce((a,b)=>a+b,0)).toBeCloseTo(1);expect(model.rows.find(x=>x.key==='over:2').observed).toBeCloseTo(.7);expect(model.rows.find(x=>x.key==='under:5').observed).toBeCloseTo(.5);expect(model.rows.find(x=>x.key==='over:4').p+model.rows.find(x=>x.key==='under:5').p).toBeCloseTo(1);});
test('invalid history and insufficient data',()=>{expect(estimate('R_100',ticks.slice(0,99))).toBeNull();expect(estimate('R_100',[...ticks,{...ticks[0],id:'OTHER:1001'}])).toBeNull();});
test('abstention and quote expiry',()=>{expect(rank(model,quotes,{stake:1,mode:'smart',roiFilter:'conservative',now:1000}).some(x=>x.eligible)).toBe(false);expect(rank(model,quotes,{stake:1,mode:'roi',now:100000}).some(x=>x.eligible)).toBe(false);expect(rank(model,quotes,{stake:1,mode:'observe',now:1000}).some(x=>x.eligible)).toBe(false);});
test('manual eligibility and ROI',()=>{const q={...quotes['over:2'],payout:2};const r=rank(model,{'over:2':q},{stake:1,mode:'manual',manualKey:'over:2',now:1000})[0];expect(r.key).toBe('over:2');expect(r.eligible).toBe(true);expect(r.roi).toBeCloseTo(r.p*2-1);});

test('disabled ROI filter permits all valid negative-return contracts',()=>{
 for(const mode of ['smart','probability','roi','balanced']){
  const rows=rank(model,quotes,{stake:1,mode,now:1000,roiFilter:'off'});
  expect(rows.filter(x=>x.eligible)).toHaveLength(18);
  expect(rows.every(x=>x.roi<0)).toBe(true);
 }
});
test('strict and custom filters remain effective, and report reasons',()=>{
 const opts={stake:1,now:1000};
 expect(rank(model,quotes,{...opts,roiFilter:'positive'}).every(x=>!x.eligible&&x.reasons.includes('Estimated ROI not positive'))).toBe(true);
 expect(rank(model,quotes,{...opts,roiFilter:'conservative'}).some(x=>x.eligible)).toBe(false);
 expect(rank(model,quotes,{...opts,roiFilter:'custom',minRoi:0}).some(x=>x.eligible)).toBe(false);
 expect(rank(model,quotes,{...opts,roiFilter:'custom',minRoi:-1}).every(x=>x.eligible)).toBe(true);
 expect(validRoiFilter('custom',NaN)).toBe(false);
 expect(rank(model,quotes,{...opts,min:1}).some(x=>x.eligible)).toBe(false);
});
test('partial quotes and manual mode are eligible without a complete set',()=>{
 const partial={'over:2':quotes['over:2']};
 expect(rank(model,partial,{stake:1,now:1000}).filter(x=>x.eligible).map(x=>x.key)).toEqual(['over:2']);
 expect(rank(model,partial,{stake:1,now:1000,mode:'manual',manualKey:'under:5'}).some(x=>x.eligible)).toBe(false);
 expect(rank(model,partial,{stake:1,now:1000,mode:'manual',manualKey:'over:2'})[0].eligible).toBe(true);
});
test('ranking priorities choose distinct candidates',()=>{
 const q={'over:0':{...quotes['over:0'],payout:1.03},'under:5':{...quotes['under:5'],payout:1.9}};
 const opts={stake:1,now:1000};
 expect(rank(model,q,{...opts,mode:'probability'})[0].key).toBe('over:0');
 expect(rank(model,q,{...opts,mode:'roi'})[0].key).toBe('under:5');
});
test('relaxed default is demo-only; real sessions retain explicit filter controls',()=>{
 expect(defaultRoiFilter('demo','smart')).toBe('off');
 expect(defaultRoiFilter('real','smart')).toBe('conservative');
 expect(defaultRoiFilter('real','roi')).toBe('positive');
});

test('broker clock rejects stale ticks, not device clock skew',()=>{
 const clock=makeBrokerClock(1700000000,100,300);
 expect(brokerTickAge(clock,{epoch:1700000000},300)).toBe(600);
 expect(isFreshBrokerTick(clock,{epoch:1700000000},300)).toBe(true);
 expect(isFreshBrokerTick(clock,{epoch:1699999993},300)).toBe(false);
 expect(isFreshBrokerTick(clock,{epoch:1700000003},300)).toBe(false);
 expect(isFreshBrokerTick(clock,{epoch:1700000000},5500)).toBe(false);
 expect(makeBrokerClock(1700000000,100,3000)).toBeNull();
 expect(makeBrokerClock(undefined,100,300)).toBeNull();
 expect(isFreshBrokerTick(null,{epoch:1700000000},300)).toBe(false);
});
