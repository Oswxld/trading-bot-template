import {financialTotals,readOverall,saveRunTotals} from '../report-finance';
describe('Match Hunter report accounting',()=>{
 beforeEach(()=>sessionStorage.clear());
 it('counts gross individual contract profit and loss, not payout or round net',()=>{
  expect(financialTotals([800,-100,-100,-150,-150,-150])).toEqual({grossProfitCents:800,grossLossCents:650,netCents:150,settled:6});
 });
 it('deduplicates repeat cumulative run snapshots and isolates account modes',()=>{
  const t=financialTotals([800,-100,-100]),later=financialTotals([800,-100,-100,-150,-150,-150]);
  expect(saveRunTotals(sessionStorage,'real:A','one',t)?.netCents).toBe(600);
  expect(saveRunTotals(sessionStorage,'real:A','one',t)?.netCents).toBe(600);
  expect(saveRunTotals(sessionStorage,'real:A','one',later)?.netCents).toBe(150);
  expect(saveRunTotals(sessionStorage,'real:A','two',t)?.netCents).toBe(750);
  expect(readOverall(sessionStorage,'demo:A')?.netCents).toBe(0);
  expect(readOverall(sessionStorage,'real:B')?.netCents).toBe(0);
  expect(readOverall(sessionStorage,'paper')?.netCents).toBe(0);
 });
 it('reports invalid history as unknown instead of silently replacing it',()=>{
  sessionStorage.setItem('match-hunter:reports:v1:paper','invalid');
  expect(readOverall(sessionStorage,'paper')).toBeNull();
  expect(saveRunTotals(sessionStorage,'paper','one',financialTotals([10]))).toBeNull();
 });
});
