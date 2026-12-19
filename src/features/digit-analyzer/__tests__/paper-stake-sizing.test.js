import {defaultStakeSizing,createSizingState,liveSizedStake,settleSizing} from '../services/stake-sizing';
import {paperCapacity,paperStopReason} from '../services/paper-analysis-order';
const s=()=>createSizingState({...defaultStakeSizing(),method:'increment',increment:'.10'},true);
const scope={baseStake:.5,balance:10,brokerBalance:10,profit:0,stopLoss:2.5,currency:'USD'};
const r={limit:10,purchased:1,pending:false,execution:'sequential',cap:1,open:new Map(),stake:.6,profit:-2,target:1,loss:2.5,streakLimit:0,streak:1};
test('simulated sequential next stake is recalculated after a verified win',()=>{
 const lost=settleSizing(s(),{contractId:'local-1',verified:true,profit:-.5,recoveryExited:false});
 const won=settleSizing(lost,{contractId:'local-2',verified:true,profit:.1,recoveryExited:false});
 expect(liveSizedStake(lost,scope).stake).toBe(.6);
 expect(liveSizedStake(won,{...scope,profit:-2}).stake).toBe(.5);
 expect(paperStopReason(r)).toBe('Next stake would exceed sequential stop loss');
 expect(paperStopReason({...r,sizing:won})).toBe('');
 expect(paperStopReason({...r,sizing:won,profit:-2.5})).toBe('Stop-loss trigger reached');
});
test('simulated sizing cannot authorize more than one outstanding trade',()=>{
 expect(paperCapacity({...r,sizing:s(),pending:true},10)).toBe(0);
 expect(paperCapacity({...r,sizing:s(),open:new Map([['local-1',{price:.6}]])},10)).toBe(0);
});
test('sizing refuses an unknown simulated balance and exhausted loss budget',()=>{
 expect(liveSizedStake(s(),{...scope,balance:NaN}).allowed).toBe(false);
 expect(liveSizedStake(s(),{...scope,profit:-2.4}).allowed).toBe(false);
});
test('duplicate simulated settlements do not advance the stake twice',()=>{
 const result={contractId:'local-1',verified:true,profit:-.5,recoveryExited:false};
 const first=settleSizing(s(),result);
 expect(settleSizing(first,result)).toBe(first);
 expect(liveSizedStake(first,scope).stake).toBe(.6);
});
