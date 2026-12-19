import {localRecoveryDebt,localRecoveryDecision,conservativeRatio} from '../local-recovery-plan';
describe('bounded local recovery planning',()=>{
 const ratio={netCents:210,stakeCents:35};
 it('replaces the original provisional result rather than double-counting delayed loss',()=>{
  const rows=[{local:210,actual:null as number|null},{local:-105,actual:null as number|null}];
  expect(localRecoveryDebt(rows)).toBe(105);
  rows[0].actual=-105;expect(localRecoveryDebt(rows)).toBe(210);
  expect(localRecoveryDebt(rows)).toBe(210);
  expect(localRecoveryDecision(210,ratio,10000,-105,105)).toMatchObject({stakeCents:70,debtCents:210});
  rows[1].actual=210;expect(localRecoveryDebt(rows)).toBe(0);
 });
 it('uses the least favorable observed acknowledged payout ratio',()=>{
  const buys=[{price:35,payout:315},{price:35,payout:280},{price:35,payout:300}];
  expect(conservativeRatio(ratio,buys)).toEqual({netCents:175,stakeCents:35});
  expect(conservativeRatio({netCents:175,stakeCents:35},[{price:70,payout:630},{price:70,payout:630},{price:70,payout:630}])).toEqual({netCents:175,stakeCents:35});
 });
 it('blocks unsupported recovery, excess stake, insufficient confirmed balance and reserved exposure',()=>{
  expect(localRecoveryDecision(105,null,10000,0,0).stakeCents).toBeNull();
  expect(localRecoveryDecision(500,ratio,10000,0,0).stakeCents).toBeNull();
  expect(localRecoveryDecision(105,ratio,100,0,0).stakeCents).toBeNull();
  expect(localRecoveryDecision(105,ratio,10000,-800,150).stakeCents).toBeNull();
  expect(localRecoveryDecision(0,null,10000,0,0).stakeCents).toBe(35);
 });
});
