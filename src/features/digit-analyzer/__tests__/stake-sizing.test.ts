import {defaultStakeSizing,createSizingState,nextSizedStake,settleSizing,validateStakeSizing} from '../services/stake-sizing';
import type {StakeSizingConfig,SizingState} from '../services/stake-sizing';
const make=(patch:Partial<StakeSizingConfig>={})=>createSizingState({...defaultStakeSizing(),...patch},true);
const scope={baseStake:.5,availableBalance:100,remainingLossBudget:10};
const loss=(s:SizingState,id:string)=>settleSizing(s,{contractId:id,verified:true,profit:-.5,recoveryExited:false});
describe('stake sizing policy',()=>{
 test('fixed is the default',()=>expect(nextSizedStake(make(),scope)).toMatchObject({allowed:true,stake:.5}));
 test('multiplier and increment advance only after verified losses',()=>{expect(nextSizedStake(loss(make({method:'multiplier'}),'a'),scope).stake).toBe(.75);expect(nextSizedStake(loss(make({method:'increment'}),'a'),scope).stake).toBe(.6);});
 test('percentage uses verified available balance',()=>expect(nextSizedStake(make({method:'percentage',percentage:'1'}),{...scope,availableBalance:75}).stake).toBe(.75));
 test('sequence begins at its first value and stops on exhaustion',()=>{let s=make({method:'sequence',sequence:['.50','.60']});expect(nextSizedStake(s,scope).stake).toBe(.5);s=loss(s,'a');expect(nextSizedStake(s,scope).stake).toBe(.6);expect(nextSizedStake(loss(s,'b'),scope).reason).toBe('Stake sequence exhausted.');});
 test('maximum stake, funds and remaining risk budget are hard limits',()=>{const s=loss(make({method:'multiplier',maxStake:'.60'}),'a');expect(nextSizedStake(s,scope).allowed).toBe(false);expect(nextSizedStake(make(),{...scope,availableBalance:.49}).allowed).toBe(false);expect(nextSizedStake(make(),{...scope,remainingLossBudget:.49}).allowed).toBe(false);});
 test('unverified and duplicate results do not advance',()=>{const s=loss(make({method:'multiplier'}),'a');expect(loss(s,'a')).toBe(s);expect(settleSizing(s,{contractId:'b',verified:false,profit:-.5,recoveryExited:false})).toBe(s);});
 test('win resets progression; recovery exit reset waits for configured exit',()=>{const win={contractId:'b',verified:true,profit:.1,recoveryExited:false};expect(settleSizing(loss(make({method:'multiplier'}),'a'),win).lossSteps).toBe(0);const s=loss(make({method:'increment',reset:'recovery-exit'}),'a');expect(settleSizing(s,win).lossSteps).toBe(1);expect(settleSizing(s,{...win,recoveryExited:true}).lossSteps).toBe(0);});
 test('invalid settings fail closed',()=>{expect(validateStakeSizing({...defaultStakeSizing(),method:'multiplier',multiplier:'4'},true).length).toBeGreaterThan(0);expect(validateStakeSizing({...defaultStakeSizing(),method:'sequence',sequence:['']},true).length).toBeGreaterThan(0);expect(validateStakeSizing({...defaultStakeSizing(),method:'increment',reset:'recovery-exit'},false).length).toBeGreaterThan(0);});
 test('rounds variable stake down to currency precision',()=>expect(nextSizedStake(make({method:'percentage',percentage:'1'}),{...scope,availableBalance:55.99}).stake).toBe(.55));
 test('snapshots configuration and preserves previous state',()=>{const c={...defaultStakeSizing(),method:'sequence' as const},s=createSizingState(c,true);c.sequence[0]='1';expect(nextSizedStake(s,scope).stake).toBe(.5);expect(loss(s,'a').lossSteps).toBe(1);expect(s.lossSteps).toBe(0);});
});
