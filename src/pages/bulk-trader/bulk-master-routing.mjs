// Guarded master execution opens a broker connection per order in either mode.
export const BULK_MASTER_MAX_WAVE=10;
export const BULK_DEMO_MASTER_MAX_WAVE=BULK_MASTER_MAX_WAVE; // Existing demo test/consumer compatibility
export const blocksAnotherBulkBatch=(rows,strict=false)=>rows.some(row=>
    (row.status==='unconfirmed'||row.status==='buying')&&(strict||typeof row.operationId==='string'));

export function validateBulkPurchaseRoute(route){
    if(!route||!['direct','server'].includes(route.kind)||typeof route.isCurrent!=='function'||!route.isCurrent()||
        (route.kind==='server'&&typeof route.prepare!=='function'))throw Error('Master purchase route unavailable. No purchase sent.');
    return route;
}

// Preparation is side-effect-free. The caller persists its transaction
// before invoking send. A prepared server order can never use directBuy.
export function prepareBulkRoutedPurchase({route,payload,createOperationId=()=>crypto.randomUUID(),directBuy}){
    if(route!==undefined)validateBulkPurchaseRoute(route);
    if(route?.kind==='server'){
        const operationId=createOperationId();
        const send=route.prepare(payload,operationId);
        if(typeof send!=='function')throw Error('Server master purchase route unavailable. No purchase sent.');
        let attempted=false;
        return Object.freeze({operationId,send:async()=>{
            if(attempted||!route.isCurrent())throw Error('Server purchase could not be confirmed.');
            attempted=true;
            return send();
        }});
    }
    if(typeof directBuy!=='function')throw Error('Direct purchase route unavailable.');
    return Object.freeze({send:directBuy});
}
