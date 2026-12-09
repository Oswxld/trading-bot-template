import { reconcileAnalysis, canClearSettlementBlock } from '../services/analysis-settlement-recovery';
import { acquireBulkRun, releaseBulkRun } from '@/pages/bulk-trader/bulk-request-safety';
import { beginOverall, recordOverall, completeOverall, readOverall, overallIdentity } from '@/pages/bulk-trader/analysis-overall-ledger';
jest.mock('../services/over-under-rate-limit',()=>({overUnderRequest:jest.fn(),overUnderWaitMs:()=>0}));
const id='CR_recovery',key='next-digit:reports:'+id,blockKey='next-digit:unconfirmed:'+id;
const row={localId:'next-digit:one',contractId:'123',status:'unconfirmed',price:1,reason:'No verified settlement for 123. Check Deriv statement.'};
const identity=overallIdentity({id,currency:'USD',mode:'real',verified:true});
const reply={proposal_open_contract:{contract_id:123,status:'won',is_sold:1,profit:0.4}};
const save=rows=>sessionStorage.setItem(key,JSON.stringify(rows));
const opts=(extra={})=>({accountId:id,key,blockKey,identity,canObserve:()=>true,force:true,requestStatus:jest.fn(async()=>reply),...extra});
beforeEach(()=>sessionStorage.clear());
afterEach(()=>releaseBulkRun(id));
it('recovers a known prior purchase, clears its matching block and updates its accounted P/L once',async()=>{
 const h=beginOverall(identity,'matches','R_100',{},100);
 const overallRecovery=recordOverall(h,row);completeOverall(h);
 save([{...row,overallRecovery}]);sessionStorage.setItem(blockKey,row.reason);
 const o=opts(),result=await reconcileAnalysis(o);
 expect(result).toMatchObject({remaining:0,blocked:false,recovered:1});
 expect(result.rows[0]).toMatchObject({status:'won',profit:.4,payout:1.4});
 expect(o.requestStatus).toHaveBeenCalledTimes(1);
 expect(readOverall(identity).totals).toMatchObject({purchased:1,settled:1,profit:.4,unresolved:0});
 await reconcileAnalysis(o);expect(readOverall(identity).totals.settled).toBe(1);
});
it('does not clear an unknown buy or an unmatched persistence failure',async()=>{
 save([row,{localId:'unknown',status:'buying',price:1}]);sessionStorage.setItem(blockKey,row.reason);
 const result=await reconcileAnalysis(opts());
 expect(result).toMatchObject({remaining:1,unknown:1,blocked:true});
 expect(sessionStorage.getItem(blockKey)).toBe(row.reason);
 expect(canClearSettlementBlock('Could not persist order evidence.',[{...row,status:'won',recoveryBlockReason:'Could not persist order evidence.'}])).toBe(false);
});
it('retains open, malformed, and mismatched broker replies',async()=>{
 save([row]);sessionStorage.setItem(blockKey,row.reason);
 for(const response of [{proposal_open_contract:{contract_id:123,status:'open',profit:0}},{proposal_open_contract:{contract_id:456,status:'won',profit:1}},{}]){
  const result=await reconcileAnalysis(opts({requestStatus:async()=>response}));
  expect(result).toMatchObject({remaining:1,blocked:true,recovered:0});
 }
});
it('does not interfere with an active purchase worker',async()=>{
 save([row]);expect(acquireBulkRun(id)).toBe(true);
 const o=opts();expect(await reconcileAnalysis(o)).toMatchObject({remaining:1,blocked:true});
 expect(o.requestStatus).not.toHaveBeenCalled();
});
it('does not apply a response after an account/socket change',async()=>{
 save([row]);let allowed=true;
 await reconcileAnalysis(opts({canObserve:()=>allowed,requestStatus:async()=>{allowed=false;return reply;}}));
 expect(JSON.parse(sessionStorage.getItem(key))[0].status).toBe('unconfirmed');
});
it('resolves isolated paper storage without touching genuine account rows',async()=>{
 save([row]);const paperKey='paper-analysis:owner:paper:matches:reports';
 sessionStorage.setItem(paperKey,JSON.stringify([row]));
 const result=await reconcileAnalysis(opts({accountId:'paper',key:paperKey,blockKey:undefined,identity:null}));
 expect(result).toMatchObject({remaining:0,blocked:false});
 expect(JSON.parse(sessionStorage.getItem(key))[0].status).toBe('unconfirmed');
});
