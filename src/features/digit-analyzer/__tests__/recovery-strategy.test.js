import {defaultRecoveryConfig} from '../services/recovery-config';
import {createRecoveryState,reserveRecoveryTrade,settleRecoveryTrade} from '../services/recovery-state';
import {resolveRecoveryPlan,recoveryCatalog,rankRecoveryCandidates} from '../services/recovery-strategy';
import {estimate} from '../services/over-under-model';
import {EXPLORER_FAMILIES} from '../services/contract-intelligence';
const original={family:'over-under',mode:'smart'};
const config=patch=>({...defaultRecoveryConfig(),enabled:true,...patch});
const settle=(s,id,profit)=>settleRecoveryTrade(reserveRecoveryTrade(s,id),{ticketId:id,contractId:'id-'+id,verified:true,status:profit>0?'won':'lost',profit});
const active=patch=>settle(createRecoveryState(config(patch)),'trigger',-.5);
const ticks=Array.from({length:1000},(_,i)=>({id:'R_100:'+i,epoch:1700000000+i,digit:i%10,quote:'100.'+(i%10)}));
const model=estimate('R_100',ticks,Object.values(EXPLORER_FAMILIES).flat());
const quote=(key,payout)=>({key,symbol:'R_100',currency:'USD',stake:1,ask:1,payout,at:1000});
const scope={model,symbol:'R_100',tickId:model.tickId,currency:'USD',stake:1,min:0,roiFilter:'off',minRoi:0,now:1000};
describe('recovery strategy selection',()=>{
 test('normal execution stays on the original strategy; observation cannot buy',()=>{
  const s=createRecoveryState(config({}));
  expect(resolveRecoveryPlan(s,original)).toMatchObject({active:false,mode:'smart',families:['over-under']});
  expect(resolveRecoveryPlan(s,{...original,mode:'observe'}).allowed).toBe(false);
 });
 test('rotates strategies after settlements and restores original mode on exit',()=>{
  let s=active({method:'strategy',selection:'rotate',strategies:['smart','probability','roi','balanced']});
  expect(resolveRecoveryPlan(s,original).mode).toBe('probability');
  expect(resolveRecoveryPlan(s,original).mode).toBe('probability');
  s=settle(s,'a',-.5);expect(resolveRecoveryPlan(s,original).mode).toBe('roi');
  s=settle(s,'b',-.5);expect(resolveRecoveryPlan(s,original).mode).toBe('balanced');
  s=settle(s,'c',.2);expect(resolveRecoveryPlan(s,original)).toMatchObject({active:false,mode:'smart'});
 });
 test('specific strategy does not switch families',()=>{
  expect(resolveRecoveryPlan(active({method:'strategy',selection:'specific',specificStrategy:'roi'}),original)).toMatchObject({mode:'roi',families:['over-under']});
 });
 test('family rotation preserves compatible original ranking strategy',()=>{
  const s=active({method:'contract',selection:'rotate',families:['over-under','parity','matches']});
  expect(resolveRecoveryPlan(s,{...original,mode:'balanced'})).toMatchObject({mode:'balanced',families:['parity']});
  expect(resolveRecoveryPlan(settle(s,'a',-.5),original).families).toEqual(['matches']);
 });
 test('both changes the strategy and family, exact choices never drift',()=>{
  const s=active({method:'both',selection:'specific',specificStrategy:'manual',fixed:{type:'DIGITMATCH',digit:1}});
  const plan=resolveRecoveryPlan(s,original);
  expect(plan.mode).toBe('manual');expect(recoveryCatalog(plan).map(c=>c.key)).toEqual(['match:1']);
 });
 test('probability and ROI priorities use actual different ranking rules',()=>{
  const quotes={'over:0':quote('over:0',1.03),'under:5':quote('under:5',1.9)};
  const plan=selection=>resolveRecoveryPlan(active({method:'strategy',selection}),original);
  expect(rankRecoveryCandidates({...scope,quotes,plan:plan('probability')}).candidate.key).toBe('over:0');
  expect(rankRecoveryCandidates({...scope,quotes,plan:plan('roi')}).candidate.key).toBe('under:5');
 });
 test('keeps exact sequence, including parity without a barrier',()=>{
  let s=active({pattern:'sequence',sequence:[{type:'DIGITUNDER',digit:7},{type:'DIGITEVEN',digit:null}]});
  expect(recoveryCatalog(resolveRecoveryPlan(s,original)).map(c=>c.key)).toEqual(['under:7']);
  s=settle(s,'a',-.5);expect(recoveryCatalog(resolveRecoveryPlan(s,original)).map(c=>c.key)).toEqual(['even']);
 });
 test('never falls back to another contract when exact choice is ineligible',()=>{
  const plan=resolveRecoveryPlan(active({}),original);
  const result=rankRecoveryCandidates({...scope,plan,quotes:{'over:0':quote('over:0',2)}});
  expect(result.candidate).toBeNull();
 });
 test('stale, wrong currency, wrong stake and stale model cannot be selected',()=>{
  const plan=resolveRecoveryPlan(active({}),original),q=quote('under:7',2);
  for(const invalid of [{...q,currency:'EUR'},{...q,stake:2},{...q,at:-100000}])expect(rankRecoveryCandidates({...scope,plan,quotes:{'under:7':invalid}}).candidate).toBeNull();
  expect(rankRecoveryCandidates({...scope,plan,tickId:'other',quotes:{'under:7':q}}).candidate).toBeNull();
 });
 test('manual recovery cannot bypass ROI or probability filters',()=>{
  const plan=resolveRecoveryPlan(active({}),original),quotes={'under:7':quote('under:7',1.01)};
  expect(rankRecoveryCandidates({...scope,plan,quotes,roiFilter:'positive'}).candidate).toBeNull();
  expect(rankRecoveryCandidates({...scope,plan,quotes,min:1}).candidate).toBeNull();
  expect(rankRecoveryCandidates({...scope,plan,quotes,roiFilter:undefined}).candidate).toBeNull();
 });
 test('legacy modes remain original outside recovery and use smart family ranking during family rotation',()=>{
  const s=active({method:'contract',selection:'rotate',families:['over-under','matches']});
  expect(resolveRecoveryPlan(s,{family:'matches',mode:'auto'})).toMatchObject({mode:'smart',families:['over-under']});
  expect(resolveRecoveryPlan(settle(s,'win',.2),{family:'matches',mode:'auto'})).toMatchObject({active:false,mode:'auto'});
 });
});
