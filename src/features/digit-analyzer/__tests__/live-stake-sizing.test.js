import {createSizingState,defaultStakeSizing,liveSizedStake,settleSizing} from '../services/stake-sizing';
import {stopReason} from '../services/over-under-session';
const scope={baseStake:.5,balance:100,brokerBalance:100,profit:0,stopLoss:2.5,currency:'USD'};
const state=(method='multiplier')=>createSizingState({...defaultStakeSizing(),method},true);
test('variable stake uses conservative balance and remaining stop budget',()=>{
 const p=state('percentage');
 expect(liveSizedStake(p,{...scope,brokerBalance:50}).stake).toBe(.5);
 expect(liveSizedStake(p,{...scope,balance:40}).stake).toBe(.4);
 expect(liveSizedStake(p,{...scope,profit:-2.4}).allowed).toBe(false);
 expect(liveSizedStake(p,{...scope,currency:'BTC'}).allowed).toBe(false);
 expect(liveSizedStake(p,{...scope,brokerBalance:NaN}).allowed).toBe(false);
});
test('verified winning settlement resets next stake before projected stop check',()=>{
 const initial=state(),lost=settleSizing(initial,{contractId:'1',verified:true,profit:-.5,recoveryExited:false});
 const won=settleSizing(lost,{contractId:'2',verified:true,profit:.2,recoveryExited:false});
 expect(liveSizedStake(lost,scope).stake).toBe(.75);
 expect(liveSizedStake(won,scope).stake).toBe(.5);
 const session={purchased:2,limit:10,profit:-2.0,target:1,maxLoss:2.5,lossLimit:0,losses:0,bulk:false,execution:'sequential',stake:.75};
 expect(stopReason(session)).toBe('Next stake would exceed sequential stop loss');
 expect(stopReason({...session,sizing:won})).toBe('');
 expect(liveSizedStake(won,{...scope,profit:-2}).allowed).toBe(true);
 expect(stopReason({...session,sizing:won,profit:-2.5})).toBe('Stop-loss trigger reached');
});
test('failed or repeated settlement does not change approved stake progression',()=>{
 const p=state();
 const loss={contractId:'1',verified:true,profit:-.5,recoveryExited:false};
 const next=settleSizing(p,loss);
 expect(settleSizing(next,loss)).toBe(next);
 expect(settleSizing(next,{...loss,contractId:'2',verified:false})).toBe(next);
 expect(liveSizedStake(next,scope).stake).toBe(.75);
});
