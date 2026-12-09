import { overallIdentity, beginOverall, recordOverall, completeOverall, readOverall, resetOverall, realizedMarkupEstimate } from '../analysis-overall-ledger';
import { newAnalysisPeriod } from '@/utils/analysis-report-period';
const id=overallIdentity({id:'CR_test',mode:'real',currency:'USD',verified:true});
const settings={stake:'1',limit:'10'};
describe('Cumulative Analyser reporting',()=>{
 beforeEach(()=>sessionStorage.clear());
 it('accumulates across executions and modes, deduplicates settlements and keeps account isolation',()=>{
  const a=beginOverall(id,'matches','R_100',settings,100);
  const open={localId:'a',contractId:'1',status:'open',price:1},win={...open,status:'won',profit:0.5};
  recordOverall(a,open);recordOverall(a,win);recordOverall(a,win);completeOverall(a);
  const b=beginOverall(id,'over-under','R_100',settings,100.5);
  recordOverall(b,{localId:'b',contractId:'2',status:'lost',price:1,profit:-1});completeOverall(b);
  const d=readOverall(id);
  expect(d).toMatchObject({startBalance:100,executions:2,completed:2,totals:{purchased:2,settled:2,stake:2,payout:1.5,profit:-0.5,grossProfit:0.5,grossLoss:1,drawdown:1}});
  expect(d.last.matches.totals.purchased).toBe(1);
  expect(readOverall({...id,id:'CR_other'}).totals.purchased).toBe(0);
 });
 it('does not infer payout for a quote, and refuses reset while a run owns the account',()=>{
  const a=beginOverall(id,'matches','R_100',settings,100);
  recordOverall(a,{localId:'a',status:'buying',price:1});
  expect(readOverall(id).totals).toMatchObject({purchased:0,payout:0,settled:0,pending:1});
  expect(resetOverall(id,100)).toBe(false);completeOverall(a);
  expect(resetOverall(id,100)).toBe(true);expect(readOverall(id).last.matches).toBeDefined();
 });
 it('prevents old login handles from writing to a new period and calculates hypothetical demo and simulated markup',()=>{
  const a=beginOverall(id,'matches','R_100',settings,100);newAnalysisPeriod('broker');
  recordOverall(a,{localId:'a',contractId:'1',status:'won',price:1,profit:0.5});completeOverall(a);
  expect(readOverall(id).totals.purchased).toBe(0);
  expect(realizedMarkupEstimate({payout:2350},id)).toBe(70.5);
  expect(realizedMarkupEstimate({payout:2350},{...id,mode:'demo'})).toBe(70.5);
  expect(realizedMarkupEstimate({payout:2350},{...id,kind:'paper'})).toBe(70.5);
  expect(realizedMarkupEstimate({payout:0},id)).toBe(0);
  expect(realizedMarkupEstimate({payout:2350},null)).toBeNull();
 });
});
