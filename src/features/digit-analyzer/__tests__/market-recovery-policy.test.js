import { marketFeedHealthy,marketRecoveryDue } from '../services/market-recovery-policy';
const healthy={phase:'ready',connection:'live',status:'streaming',symbol:'R_100',tickId:'R_100:123',tickAt:10000,stateSince:10000};
describe('Public market recovery policy',()=>{
 it('does not reload a healthy stream even on Run',()=>{
  expect(marketFeedHealthy(healthy,12000)).toBe(true);
  expect(marketRecoveryDue(healthy,12000,null,0,true)).toBe(false);
 });
 it('reloads an errored or stale feed',()=>{
  expect(marketRecoveryDue({...healthy,status:'error'},12000,null,0,true)).toBe(true);
  expect(marketRecoveryDue(healthy,17000,null,0)).toBe(true);
 });
 it('allows pending subscriptions time and bounds reconnect frequency',()=>{
  const loading={...healthy,phase:'loading',connection:'connecting',status:'idle',tickId:null};
  expect(marketRecoveryDue(loading,12000,null,0,true)).toBe(false);
  expect(marketRecoveryDue(loading,41000,null,0)).toBe(true);
  expect(marketRecoveryDue({...healthy,status:'error'},12000,11000,1,true)).toBe(false);
  expect(marketRecoveryDue({...healthy,status:'error'},25000,10000,2)).toBe(false);
  expect(marketRecoveryDue({...healthy,status:'error'},27000,10000,2)).toBe(true);
 });
});
