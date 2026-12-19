import {createSizingState,defaultStakeSizing,settleSizing,liveSizedStake} from '../services/stake-sizing';
import {stopReason,slots,waveSize} from '../services/next-digit-session.mjs';
const config={...defaultStakeSizing(),method:'increment',increment:'.10',maxStake:'2'};
const initial=()=>createSizingState(config,true);
const settled=(s,id,profit,recoveryExited=false)=>settleSizing(s,{contractId:id,verified:true,profit,recoveryExited});
const scope={baseStake:.5,balance:25,brokerBalance:25,profit:0,stopLoss:2.5,currency:'USD'};
const run={purchased:1,limit:10,profit:-2,stopLoss:2.5,takeProfit:null,lossLimit:0,losses:1,bulk:false,execution:'sequential',cap:1,stake:.6,balance:25,brokerBalance:25,pending:0,open:new Map(),busy:false,running:true};
test('next-digit sizing evaluates the new stake rather than the previous trade when checking projected loss',()=>{
 expect(stopReason(run)).toBe('Next stake would exceed sequential stop loss');
 const sizing=settled(settled(initial(),'a',-.5),'b',.1);
 expect(stopReason({...run,sizing})).toBe('');
 expect(liveSizedStake(sizing,{...scope,profit:-2}).stake).toBe(.5);
 expect(stopReason({...run,sizing,profit:-2.5})).toBe('Stop-loss trigger reached');
});
test('sequential sizing cannot allocate a second slot while a contract is open or pending',()=>{
 const sized={...run,sizing:initial()};
 expect(slots(sized)).toBe(1);
 expect(waveSize({...sized,open:new Map([['a',{price:.6}]])},null)).toBe(0);
 expect(waveSize({...sized,pending:1},null)).toBe(0);
});
test('sizing remains independent of contract family and resets only at the configured recovery exit',()=>{
 let s=createSizingState({...config,reset:'recovery-exit'},true);
 s=settled(s,'a',-.5);expect(liveSizedStake(s,scope).stake).toBe(.6);
 s=settled(s,'b',.1);expect(liveSizedStake(s,scope).stake).toBe(.6);
 s=settled(s,'c',.4,true);expect(liveSizedStake(s,scope).stake).toBe(.5);
});
test('changed broker balance invalidates previously calculated percentage stake',()=>{
 const s=createSizingState({...config,method:'percentage',percentage:'1'},false);
 expect(liveSizedStake(s,scope).stake).toBe(.25);
 expect(liveSizedStake(s,{...scope,brokerBalance:20}).stake).toBe(.2);
 expect(liveSizedStake(s,{...scope,brokerBalance:0}).allowed).toBe(false);
});
