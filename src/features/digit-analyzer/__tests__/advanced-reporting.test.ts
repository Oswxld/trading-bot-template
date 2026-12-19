import {advancedTradeFields} from '../services/advanced-trade-fields';
import {createRecoveryState,reserveRecoveryTrade,settleRecoveryTrade} from '../services/recovery-state';
import {defaultRecoveryConfig} from '../services/recovery-config';
import {recoveryTradeMetrics} from '@/pages/bulk-trader/analysis-session-metrics';
import {analysisCsv} from '@/pages/bulk-trader/analysis-activity-model';
test('ordinary runs retain their legacy rows',()=>expect(advancedTradeFields({stake:.5},null)).toEqual({}));
test('snapshots recovery attempt and requested stake independently of confirmed price',()=>{
 const initial=createRecoveryState({...defaultRecoveryConfig(),enabled:true});
 const recovery=settleRecoveryTrade(reserveRecoveryTrade(initial,'a'),{ticketId:'a',contractId:'1',verified:true,status:'lost',profit:-.5});
 expect(advancedTradeFields({recovery,stake:.75},{active:true,mode:'manual',attempt:1})).toEqual({analysisPhase:'recovery',recoveryCycle:1,recoveryAttempt:1,recoveryStrategy:'manual',sizingMethod:'fixed',requestedStake:.75});
});
test('recovery totals exclude normal, failed and duplicate trades',()=>{
 const won={analysisPhase:'recovery',contractId:'a',price:.5,payout:.9,profit:.4,status:'won'};
 const normal={...won,contractId:'b',analysisPhase:'normal',profit:-.5,payout:0,status:'lost'};
 const failed={analysisPhase:'recovery',contractId:null,status:'failed',requestedStake:.75};
 expect(recoveryTradeMetrics([won,won,normal,failed])).toMatchObject({purchased:1,settled:1,stake:.5,profit:.4});
 expect(recoveryTradeMetrics([normal])).toBeNull();
});
test('CSV adds advanced metadata only when recorded and preserves actual confirmed stake',()=>{
 const row={analysisPhase:'recovery',contractId:'a',contractType:'DIGITUNDER',prediction:'7',price:.5,requestedStake:.75,status:'won',profit:.4,payout:.9,recoveryAttempt:1};
 const text=analysisCsv([row]);expect(text).toContain('"Requested stake"');expect(text).toContain('"0.75"');expect(text).toContain('"0.5"');
 expect(analysisCsv([{contractType:'DIGITUNDER'}])).not.toContain('Requested stake');
});
