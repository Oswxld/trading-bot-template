import {getSessionMetrics,riskStopReason,sessionLifecycle,createRiskLatch} from '../bulk-session-risk';

const row=(contractId,status,profit,sessionId='s',price=.5)=>({contractId,status,profit,sessionId,price});
describe('Bulk Trader current-session risk and accounting',()=>{
    it('isolates sessions, ignores duplicate confirmations, and uses verified realized outcomes only',()=>{
        const metrics=getSessionMetrics([row('1','won',.4),row('2','lost',-.5),row('3','open',null),
            row('1','won',.4),row('old','won',50,'previous'),{sessionId:'s',status:'unconfirmed'}],'s');
        expect(metrics).toMatchObject({confirmed:3,settled:2,wins:1,losses:1,open:1,unconfirmed:1,
            totalStake:1.5,netProfit:-.1,totalPayout:.9,winRate:50});
        expect(getSessionMetrics([],null).winRate).toBeNull();
    });
    it('stops exactly at enabled settled thresholds and never uses open payout as profit',()=>{
        const loss=getSessionMetrics([row('1','lost',-.5),row('2','open',null)],'s');
        expect(riskStopReason({stopLoss:.5},loss)).toBe('Stop Loss reached');
        expect(riskStopReason({stopLoss:.6},loss)).toBe('');
        expect(riskStopReason({stopLoss:null,takeProfit:null},loss)).toBe('');
        expect(riskStopReason({takeProfit:.4},getSessionMetrics([row('1','won',.4)],'s'))).toBe('Take Profit reached');
    });
    it('fails closed for invalid settlement and latches the first stop reason',()=>{
        expect(riskStopReason({},getSessionMetrics([row('1','won',null)],'s'))).toBe('Settlement verification required');
        const latch=createRiskLatch({stopLoss:.5,takeProfit:1});
        expect(latch.check({netProfit:-.5})).toBe('Stop Loss reached');
        expect(latch.check({netProfit:2})).toBe('Stop Loss reached');
        expect(latch.stop('User stopped')).toBe('Stop Loss reached');
    });
    it('separates dispatch completion from settlement and reconciliation',()=>{
        expect(sessionLifecycle({status:'idle',preflight:true})).toBe('Starting');
        expect(sessionLifecycle({status:'running',waiting:'capacity'})).toBe('API cooldown');
        expect(sessionLifecycle({status:'running',reason:'User stopped'})).toBe('Stopping');
        expect(sessionLifecycle({status:'finished',metrics:{open:2}})).toBe('Settling');
        expect(sessionLifecycle({status:'finished',metrics:{unconfirmed:1}})).toBe('Reconciliation required');
        expect(sessionLifecycle({status:'finished',metrics:{open:0}})).toBe('Completed');
    });
});
