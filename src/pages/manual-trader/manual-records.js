import {upsertBulkRecord} from '../bulk-trader/bulk-trade-records';

export const manualRecordKey=(accountId,simulated)=>'manual-trader:records:v1:'+String(simulated)+':'+encodeURIComponent(accountId);
export const hasUnresolvedManualTrade=rows=>rows.some(row=>['buying','open','unconfirmed'].includes(row.status));

export function readManualRecords(storage,accountId,simulated){
    if(!accountId)return [];
    const rows=JSON.parse(storage.getItem(manualRecordKey(accountId,simulated))||'[]');
    if(!Array.isArray(rows)||rows.some(row=>!row||typeof row.localId!=='string'||row.accountId!==accountId||row.simulated!==simulated||!['buying','open','unconfirmed','failed','skipped','won','lost','quoting'].includes(row.status)))throw Error('Trade history could not be verified. Check your account statement.');
    return rows;
}
export function writeManualRecord(storage,accountId,simulated,row){
    if(!accountId||row.accountId!==accountId||row.simulated!==simulated)throw Error('Account mismatch in trade record.');
    const rows=upsertBulkRecord(readManualRecords(storage,accountId,simulated),row);
    storage.setItem(manualRecordKey(accountId,simulated),JSON.stringify(rows));
    return rows;
}

export function clearManualRecords(storage,accountId,simulated){
    if(!accountId)throw Error('Select an account before resetting reports.');
    if(hasUnresolvedManualTrade(readManualRecords(storage,accountId,simulated)))throw Error('Outstanding trades cannot be reset. Check your Deriv account statement.');
    storage.removeItem(manualRecordKey(accountId,simulated));
}
