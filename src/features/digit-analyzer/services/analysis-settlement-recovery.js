import { acquireBulkRun, releaseBulkRun } from '@/pages/bulk-trader/bulk-request-safety';
import { isVerifiedSettlement, mergeContractSettlement } from '@/pages/bulk-trader/bulk-contract-monitor';
import { recoverOverallSettlement } from '@/pages/bulk-trader/analysis-overall-ledger';
import { overUnderRequest, overUnderWaitMs } from './over-under-rate-limit';

export const unresolvedAnalysisRow = row => !row?.reconciled && ['open','buying','unconfirmed'].includes(row?.status);
const knownId = row => /^\d+$/.test(String(row?.contractId || '')) && Number.isSafeInteger(Number(row.contractId)) && Number(row.contractId)>0;
const validPrice = row => row.price !== null && row.price !== undefined && Number.isFinite(Number(row.price)) && Number(row.price)>0;
const readRows = key => {
    const rows = JSON.parse(sessionStorage.getItem(key) || '[]');
    if (!Array.isArray(rows)) throw Error('Invalid stored analysis records.');
    return rows;
};
const inflight = new Map(), checked = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const snapshot = (key, blockKey) => {
    const rows=readRows(key), remaining=rows.filter(unresolvedAnalysisRow);
    const marker=blockKey ? sessionStorage.getItem(blockKey) : null;
    return {rows,remaining:remaining.length,unknown:remaining.filter(row=>!knownId(row)||!validPrice(row)).length,
        blocked:Boolean(marker||remaining.length),marker};
};
// Only a block backed by the actual recovered purchase can be cleared.
// An orphaned marker, failed evidence write or unknown buy must remain blocked.
export function canClearSettlementBlock(marker,rows){
    if(!marker||rows.some(unresolvedAnalysisRow))return false;
    if(/persist|storage|write|evidence/i.test(marker))return false;
    return rows.some(row=>['won','lost'].includes(row.status)&&row.recoveryBlockReason&&
        (row.recoveryBlockReason===marker ||
        /earlier purchase may not have confirmed/i.test(marker)));
}

/** Shared, bounded read-only sweep for the two genuine Analysis modes.
 * Isolated paper mode supplies its own storage key, identity and mock request.
 * No purchase, sell, or estimated outcome is ever produced here.
 */
export function reconcileAnalysis({accountId,key,blockKey,identity,canObserve,requestStatus,capacity=()=>true,force=false}){
    if(!accountId||!canObserve())return Promise.resolve(null);
    if(inflight.has(key))return inflight.get(key);
    let before;
    try{before=snapshot(key,blockKey);}catch{return Promise.resolve(null);}
    if(!before.remaining||!acquireBulkRun(accountId))return Promise.resolve(before);
    const task=(async()=>{
        try{
            const now=Date.now(),last=checked.get(key)||new Map();
            checked.set(key,last);
            const liveIds=new Set(before.rows.filter(unresolvedAnalysisRow).map(row=>String(row.contractId)));
            for(const id of last.keys())if(!liveIds.has(id))last.delete(id);
            const candidates=before.rows.filter(row=>unresolvedAnalysisRow(row)&&knownId(row)&&validPrice(row)&&
                (force||!last.has(String(row.contractId))||now-last.get(String(row.contractId))>=5000))
                .sort((a,b)=>(last.get(String(a.contractId))??0)-(last.get(String(b.contractId))??0)).slice(0,8);
            for(const row of candidates){
                if(!canObserve()||!capacity())break;
                const id=String(row.contractId),deadline=Date.now()+10000;
                const stillAllowed=()=>canObserve()&&Date.now()<deadline;
                last.set(id,Date.now());
                let reply;
                let timer;
                try{
                    reply=await Promise.race([
                        requestStatus(id,stillAllowed),
                        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),10000);})
                    ]);
                }catch{continue;}finally{clearTimeout(timer);}
                if(!stillAllowed())break;
                const contract=reply?.proposal_open_contract;
                if(!isVerifiedSettlement(contract)||String(contract.contract_id)!==id)continue;
                const latest=readRows(key);
                const old=latest.find(x=>x.localId===row.localId&&String(x.contractId)===id&&unresolvedAnalysisRow(x));
                if(!old||!validPrice(old))continue;
                const settled={...mergeContractSettlement(old,contract),reconciled:true,
                    recoveryBlockReason:old.reason||before.marker||'Verified previous open contract',
                    reason:'Settlement verified by account-bound status request.',
                    exitTickTime:contract.exit_tick_time??old.exitTickTime??null};
                // Persist authoritative report first. If it cannot be stored,
                // never remove the safety block or permit new purchases.
                sessionStorage.setItem(key,JSON.stringify(latest.map(x=>x.localId===old.localId?settled:x)));
                recoverOverallSettlement(identity,old,settled);
            }
            if(!canObserve())return null;
            const result=snapshot(key,blockKey);
            if(blockKey&&canClearSettlementBlock(result.marker,result.rows)){
                sessionStorage.removeItem(blockKey);
            }
            return {...snapshot(key,blockKey),recovered:Math.max(0,before.remaining-result.remaining)};
        }catch{return null;}
        finally{releaseBulkRun(accountId);}
    })();
    inflight.set(key,task);
    void task.finally(()=>{if(inflight.get(key)===task)inflight.delete(key);});
    return task;
}
export const brokerRecoveryOptions = ({accountId,api,identity,canObserve}) => ({
    accountId,key:'next-digit:reports:'+accountId,blockKey:'next-digit:unconfirmed:'+accountId,identity,canObserve,
    capacity:()=>overUnderWaitMs('settlement')===0,
    requestStatus:(id,allowed)=>overUnderRequest(api,{proposal_open_contract:1,contract_id:Number(id)},allowed,8000,'settlement'),
});

// A queued intent is bounded and cancellable. Background reconciliation can
// keep running after cancellation or expiry, but cannot start another order.
export async function waitForAnalysisRecovery(options,canContinue,onProgress,timeoutMs=30000){
    const deadline=Date.now()+timeoutMs;
    let first=true;
    while(canContinue()&&Date.now()<deadline){
        const result=await Promise.race([
            reconcileAnalysis({...options,force:first}),
            sleep(Math.min(750,Math.max(0,deadline-Date.now()))).then(()=>null)
        ]);
        first=false;
        if(!canContinue()||Date.now()>=deadline)break;
        if(result){
            onProgress?.(result);
            if(!result.blocked)return true;
            if(result.unknown||(!result.remaining&&result.marker))return false;
        }
        await sleep(500);
    }
    return false;
}
