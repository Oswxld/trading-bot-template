import {loadSignal,loadedSignalCurrent} from '../signal-transfer';
import {scoreMarketSignals,type SignalScanConfig,type SignalQuote} from '../signal-scoring';
import type {SignalMarketScanner} from '../market-scanner';
const now=100000;
const ticks=Array.from({length:500},(_,i)=>{const epoch=1000+2*i,digit=i%2?2:9;return {id:'history:R_100:'+epoch+':'+(i+1),epoch,digit,quote:'1000.0'+digit};});
const config:SignalScanConfig={sampleSize:500,contractKey:'even',currency:'USD',referenceStake:1,quoteSource:'broker',now,plannedMarkets:1};
const q:SignalQuote={symbol:'R_100',key:'even',currency:'USD',stake:1,ask:1,payout:1.95,at:now-100,duration:1,source:'broker'};
const result=scoreMarketSignals('R_100',ticks,{even:q},config),signal=result.signal!;
function fixture(){
 let current=true;
 const scanner={qualified:()=>current?[signal]:[],snapshot:()=>({rows:[{market:{symbol:'R_100',displayName:'Volatility 100 Index'},result}]})} as unknown as SignalMarketScanner;
 return {scanner,invalidate:()=>{current=false;}};
}
describe('Signal handoff',()=>{
 it('copies market, contract and entry for review only, bound to exact scan and owner',()=>{
  const {scanner}=fixture();const draft=loadSignal(scanner,signal,'CR1',true,now);
  expect(draft).toMatchObject({accountId:'CR1',symbol:'R_100',marketName:'Volatility 100 Index',contractKey:'even',entryDigit:9,duration:1,loadedAt:now});
  expect(Object.isFrozen(draft)).toBe(true);expect(loadedSignalCurrent(draft,scanner,'CR1',true,now)).toBe(true);
  expect(loadedSignalCurrent(draft,scanner,'CR2',true,now)).toBe(false);
  expect(loadedSignalCurrent(draft,fixture().scanner,'CR1',true,now)).toBe(false);
 });
 it('refuses obsolete clicks, changed owner, missing authorization and expired quotes',()=>{
  const {scanner,invalidate}=fixture();const draft=loadSignal(scanner,signal,'CR1',true,now);
  expect(loadSignal(scanner,{...signal},'CR1',true,now)).toBeNull();
  expect(loadSignal(scanner,signal,'CR1',false,now)).toBeNull();
  expect(loadSignal(scanner,signal,'',true,now)).toBeNull();
  expect(loadSignal(scanner,signal,'CR1',true,signal.quoteExpiresAt)).toBeNull();
  expect(loadedSignalCurrent(draft,scanner,'CR1',true,signal.quoteExpiresAt)).toBe(false);
  invalidate();expect(loadSignal(scanner,signal,'CR1',true,now)).toBeNull();
  expect(loadedSignalCurrent(draft,scanner,'CR1',true,now)).toBe(false);
 });
});
