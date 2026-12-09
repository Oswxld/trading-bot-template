import { analysisSessionMetrics } from '../analysis-session-metrics';
describe('Analysis session display totals', () => {
    it('counts confirmed purchases, realized payouts and settled win rate inputs only', () => {
        const rows = [
            {contractId:'1',status:'won',price:0.5,profit:0.2,payout:99},
            {contractId:'2',status:'lost',price:0.5,profit:-0.5},
            {contractId:'3',status:'open',price:0.5},
            {status:'buying',price:0.5},
            {status:'unconfirmed',price:0.5},
            {status:'failed',price:0.5},
        ];
        const result = analysisSessionMetrics(rows);
        expect(result).toMatchObject({purchased:3,settled:2,wins:1,losses:1,open:1,pending:1,unresolved:1,stake:1.5,payout:0.7,exposure:0.5});
        expect(result.profit).toBeCloseTo(-0.3);
    });
    it('counts a confirmed but unresolved contract without inventing a settlement', () => {
        expect(analysisSessionMetrics([{contractId:'known',status:'unconfirmed',price:0.5}])).toMatchObject({purchased:1,stake:0.5,settled:0,payout:0,unresolved:1});
    });
    it('retains totals beyond a 500-row report window', () => {
        const rows = Array.from({length:1000},(_,i)=>({contractId:String(i+1),status:'won',price:1,profit:0.1}));
        expect(analysisSessionMetrics(rows)).toMatchObject({purchased:1000,settled:1000,wins:1000,stake:1000});
        expect(analysisSessionMetrics(rows).payout).toBeCloseTo(1100);
    });
});
