import { PaperSession } from '../paper-session';
import { projectPaperLosses, recommendPaperStake, recommendAccountStake } from '../paper-stake-plan';
import type { PaperConfig } from '../paper-session';
const base:PaperConfig={symbol:'R_100',model:'ensemble',startingBalanceCents:10000,stakeCents:100,maxRounds:50};
describe('paper starting balance and stake stress test',()=>{
 it('starts with configured funds and peak; defaults remain backward compatible',()=>{
  const p=new PaperSession();const s=p.start(base);
  expect(s.balanceCents).toBe(10000);expect(s.peakCents).toBe(10000);expect(s.config?.startingBalanceCents).toBe(10000);
  p.stop();expect(p.reset().balanceCents).toBe(100000);
  expect(p.start({...base,startingBalanceCents:undefined}).balanceCents).toBe(100000);
 });
 it('rejects invalid balances and limits larger than the configured balance',()=>{
  for(const balance of [0,-1,1.5,100000001,Infinity])expect(()=>new PaperSession().start({...base,startingBalanceCents:balance})).toThrow();
  expect(()=>new PaperSession().start({...base,lossCents:10001})).toThrow();
 });
 it('uses all three legs and the exact cumulative recovery stakes',()=>{
  const r=projectPaperLosses({...base,recovery:{maxAttempts:null,action:'stop'}},3);
  expect(r.rounds).toBe(3);expect(r.drawdownCents).toBe(1425);expect(r.remainingCents).toBe(8575);expect(r.largestStakeCents).toBe(225);
 });
 it('honors risk limits, round caps, and recovery actions',()=>{
  expect(projectPaperLosses({...base,lossCents:599}).rounds).toBe(1);
  expect(projectPaperLosses({...base,maxRounds:2}).rounds).toBe(2);
  const recovery={maxAttempts:1,action:'stop' as const};
  expect(projectPaperLosses({...base,recovery}).rounds).toBe(2);
  expect(projectPaperLosses({...base,recovery:{...recovery,action:'reset'}},3).drawdownCents).toBe(1050);
  expect(projectPaperLosses({...base,minBalanceCents:9800}).rounds).toBe(0);
 });
 it('recommends the largest cent stake fitting the 25% budget and target',()=>{
  const r=recommendPaperStake(base,5);
  expect(r.stakeCents).toBe(166);expect(r.projection?.drawdownCents).toBe(2490);
  expect(recommendPaperStake({...base,lossCents:600},5).stakeCents).toBe(40);
  expect(recommendPaperStake({...base,maxRounds:2},5).stakeCents).toBeNull();
  expect(recommendPaperStake({...base,recovery:{maxAttempts:1,action:'reset'}},5).stakeCents).toBeNull();
  expect(recommendPaperStake({...base,startingBalanceCents:1,stakeCents:1},1).stakeCents).toBeNull();
 });
 it('respects a custom recovery target and rounds stakes upward',()=>{
  const config={...base,recovery:{maxAttempts:null,action:'stop' as const,targetCents:1000}};
  const r=recommendPaperStake(config,3);
  expect(r.stakeCents).not.toBeNull();
  expect(r.projection!.drawdownCents).toBeLessThanOrEqual(2500);
  expect(projectPaperLosses({...config,stakeCents:r.stakeCents!+1},3).drawdownCents).toBeGreaterThan(2500);
 });
});

describe('verified balance and modeled account stake planning',()=>{
 it('requires an explicit balance and never increases a recommendation to the minimum',()=>{
  expect(()=>recommendAccountStake({...base,startingBalanceCents:undefined},5)).toThrow();
  expect(recommendAccountStake({...base,startingBalanceCents:2000},5).stakeCents).toBeNull();
  expect(recommendAccountStake({...base,startingBalanceCents:10000},5).stakeCents).toBe(166);
 });
 it('honors the target and stricter limits with fixed stakes',()=>{
  expect(recommendAccountStake(base,10).stakeCents).toBe(83);
  expect(recommendAccountStake({...base,lossCents:300},5).stakeCents).toBeNull();
  expect(recommendAccountStake(base,5).assumedGrossMultiplier).toBeNull();
 });
 it('recommends a modeled base stake with unlimited recovery enabled and respects the minimum',()=>{
  const recovery={maxAttempts:null,action:'stop' as const};
  const config={...base,recovery};
  const result=recommendAccountStake(config,5);
  expect(result.assumedGrossMultiplier).toBe(9);
  expect(result.stakeCents).not.toBeNull();
  expect(result.stakeCents!).toBeLessThan(166);
  expect(result.projection?.rounds).toBe(5);
  expect(result.projection!.drawdownCents).toBeLessThanOrEqual(2500);
  expect(recommendAccountStake({...config,startingBalanceCents:2000},5).stakeCents).toBeNull();
  expect(recommendAccountStake({...config,lossCents:1000},5).stakeCents).toBeNull();
 });
});
