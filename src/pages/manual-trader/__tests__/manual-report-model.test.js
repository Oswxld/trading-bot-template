import {manualReportMetrics} from '../manual-report-model';
const row=(id,timestamp,profit,status='won',currency='USD')=>({contractId:id,timestamp,profit,status,currency,price:2});
test('counts distinct verified settled trades and separates current visit from retained history',()=>{
    const rows=[row('3',30,-2,'lost'),row('2',20,1),row('1',10,-2,'lost'),row('2',20,1),row('4',40,null,'open'),row('5',50,100,'unconfirmed'),row('6',60,100,'won','EUR')];
    const m=manualReportMetrics(rows,'USD',20);
    expect(m.totals).toMatchObject({confirmed:4,settled:3,netProfit:-3,totalStake:8,totalPayout:3,open:1,unconfirmed:1});
    expect(m.session.netProfit).toBe(-1);
    expect(m.grossProfit).toBe(1);
    expect(m.grossLoss).toBe(-4);
    expect(m.maxDrawdown).toBe(3);
    expect(m.excluded).toBe(1);
});
test('no currency or settlements produces no fabricated return or win rate',()=>{
    const m=manualReportMetrics([row('1',10,null,'open')],undefined,0);
    expect(m.rows).toEqual([]);
    expect(m.totals.winRate).toBeNull();
    expect(m.totals.netProfit).toBe(0);
});
