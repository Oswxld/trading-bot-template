import {roundPreview} from '../round-preview';
import {emptyRecovery} from '../recovery';
const input={stakeCents:150,cycle:{...emptyRecovery(),lossCents:300},recoveryEnabled:true,active:true,paused:false,blocked:false,symbol:'R_100',now:1000};
describe('round preview',()=>{
 it('calculates all paper amounts from the same recovery stake',()=>{
  expect(roundPreview({...input,paperMultiplier:9})).toMatchObject({state:'active',attempt:1,stake:150,cost:450,payout:1350,net:900,loss:300,cycleNet:600,cycleExposure:750});
  expect(roundPreview({...input,stakeCents:225,cycle:{...input.cycle,lossCents:750,attempts:1},paperMultiplier:9})).toMatchObject({attempt:2,cost:675,payout:2025,net:1350,cycleNet:600,cycleExposure:1425});
 });
 it('scales a recent broker payout ratio, never uses the paper multiplier',()=>{
  const quote={symbol:'R_100',stakeCents:100,payoutCents:800,quotedAt:900,sourceId:'source'};
  expect(roundPreview({...input,stakeCents:160,quote})).toMatchObject({basis:'estimate',payout:1280,cost:480,net:800,cycleNet:500});
  expect(roundPreview({...input,quote,now:47000})).toMatchObject({basis:'unavailable',payout:null,net:null,cycleNet:null});
  expect(roundPreview({...input,quote,symbol:'R_50'}).payout).toBeNull();
  expect(roundPreview(input).payout).toBeNull();
 });
 it('does not mix a stopped session loss into a new session preview',()=>{
  expect(roundPreview({...input,active:false,stakeCents:100,paperMultiplier:9})).toMatchObject({state:'ready',attempt:0,loss:0,cycleNet:600,cycleExposure:300});
 });
 it('displays paused/blocked recovery honestly and invalid stakes as unknown',()=>{
  expect(roundPreview({...input,paused:true}).state).toBe('paused');
  expect(roundPreview({...input,blocked:true}).state).toBe('blocked');
  expect(roundPreview({...input,stakeCents:NaN,paperMultiplier:9})).toMatchObject({stake:null,cost:null,payout:null,net:null});
 });
});
