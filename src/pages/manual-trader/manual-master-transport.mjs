// Browser transport adapter. An opted-in master account must resolve its route
// before buying. A failing/ambiguous route or server purchase never falls back.
const tokenPattern=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const operationPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const brokerId=id=>typeof id==='string'&&/^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id));
const supported=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const exactFields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).filter(k=>o[k]!==undefined).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)&&o[k]!==undefined);
const barriers=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const routeError=(mode='demo')=>Error((mode==='real'?'Real':'Demo')+' purchase route unavailable. No purchase sent.');
const purchaseError=()=>Error('Server purchase could not be confirmed.');
const receiptFormat = 'application/x-ndjson';

// Only a complete first line can acknowledge an order. Keep draining the
// connection while the server finishes the follower ledger. Later records
// can neither confirm a missing master buy nor invalidate a confirmed one.
async function readMasterReceipt(reader, timer) {
    let size = 0;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let line = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) throw purchaseError();
            size += value.byteLength;
            if (size > 16384) throw purchaseError();
            const split = value.indexOf(10);
            if (split < 0) {
                line += decoder.decode(value, { stream: true });
                continue;
            }
            const record = JSON.parse(line + decoder.decode(value.subarray(0, split)));
            if (record?.type !== 'master_receipt' || record.success !== true || record.brokerContractVerified !== false)
                throw purchaseError();
            return record;
        }
    } finally {
        void drainReceipt(reader, timer, size);
    }
}

async function drainReceipt(reader, timer, size) {
    try {
        while (size <= 16384) {
            const { done, value } = await reader.read();
            if (done) return;
            size += value.byteLength;
        }
        await reader.cancel();
    } catch {
        // Never retry a buy because the follower report was interrupted.
    } finally {
        clearTimeout(timer);
        reader.releaseLock();
    }
}

async function post(fetcher,path,token,body,timeoutMs,broadcast){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    let streaming=false;
    try{
        const response=await fetcher(path,{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...(broadcast?{Accept:receiptFormat,'X-Broadcast-Revision':String(broadcast.revision)}:{})},body:JSON.stringify(body)});
        if(!response.ok)throw Error('REQUEST_UNCONFIRMED');
        if(broadcast&&response.headers?.get?.('content-type')?.split(';')[0].trim()===receiptFormat){
            const reader=response.body.getReader();
            streaming=true;
            return await readMasterReceipt(reader,timer);
        }
        return await response.json();
    }finally{if(!streaming)clearTimeout(timer);}
}
export const requiresManualMasterRoute=({enabled,realEnabled,simulated,mode})=>!simulated&&((mode==='demo'&&enabled==='true')||(mode==='real'&&realEnabled==='true'));

// Only share a positive routing hint within one joined broadcast. The order
// endpoint still checks ownership, master status and revision on every buy.
// Never cache a token, purchase, operation ID, or a caller's send guards.
const roleLookups = new WeakMap();
const ROLE_TTL_MS = 30_000;

function forgetLookup(key, lookup) {
    if (key && roleLookups.get(key) === lookup) roleLookups.delete(key);
}

async function readRoute(fetcher, token, accountId, mode) {
    const role = await post(fetcher, '/api/copy-trading/role', token, { accountId }, 12000);
    if (role?.success !== true || role.enabled !== true || role.executionEnabled !== false ||
        role.accountType !== mode || role.accountId !== accountId) throw routeError(mode);
    const enabled = mode === 'real' ? role.manualRealMasterOrderEnabled : role.manualMasterOrderEnabled;
    if (role.role === 'follower' && enabled === false) return { direct: true };
    if (role.role !== 'master' || enabled !== true) throw routeError(mode);
    return Object.freeze({ direct: false, quoteEnabled: role.analysisMasterQuoteEnabled === true });
}

function roleLookup(key, fetcher, token, accountId, mode) {
    if (!key) return { promise: readRoute(fetcher, token, accountId, mode) };
    const previous = roleLookups.get(key);
    const now = performance.now();
    if (previous && now - previous.started < ROLE_TTL_MS) return previous;
    const lookup = { started: now, promise: readRoute(fetcher, token, accountId, mode) };
    roleLookups.set(key, lookup);
    lookup.promise.then(role => {
        if (role.direct) forgetLookup(key, lookup);
    }, () => forgetLookup(key, lookup));
    return lookup;
}

export async function resolveManualPurchaseRoute({broadcast,accountId,getSessionToken,canSend,canReceive=canSend,fetcher=fetch,mode='demo'}){
    const token=getSessionToken();
    const current=()=>canSend()&&getSessionToken()===token&&
        (!broadcast||(broadcast.accountId===accountId&&broadcast.mode===mode&&broadcast.isCurrent(token)));
    const receiveCurrent=()=>canReceive()&&getSessionToken()===token;
    if(!['real','demo'].includes(mode)||typeof token!=='string'||!tokenPattern.test(token)||!current()||typeof accountId!=='string'||!accountId||/_ADMIN_TEST$/i.test(accountId))throw routeError(mode);
    const key=broadcast?.routeKey;
    const lookup=roleLookup(key,fetcher,token,accountId,mode);
    let role;
    try{role=await lookup.promise;}catch{throw routeError(mode);}
    // Every caller keeps its own run, stop, account and connection guards.
    if(!current())throw routeError(mode);
    if(!broadcast&&role.direct)return Object.freeze({kind:'direct',isCurrent:current});
    if(role.direct)throw routeError(mode);
    return Object.freeze({kind:'server',isCurrent:current,quoteEnabled:role.quoteEnabled,prepare(payload,operationId,quote=undefined,{botReceipt=false,entry=undefined,payoutReceipt=false}={}){
        const p=payload?.parameters;
        if(entry!==undefined&&(quote!==undefined||!exactFields(entry,['tickEpoch'])||!Number.isSafeInteger(entry.tickEpoch)||entry.tickEpoch<1||p?.contract_type!=='DIGITMATCH'||p.duration!==1))throw Error('Invalid master entry deadline. No purchase sent.');
        if(quote!==undefined&&!role.quoteEnabled)throw routeError(mode);
        if(typeof operationId!=='string'||!operationPattern.test(operationId)||payload?.buy!=='1'||!supported.has(p?.contract_type)||
           (!exactFields(payload,['buy','price','parameters'])||!exactFields(p,['amount','basis','contract_type','currency','duration','duration_unit','underlying_symbol',...(barriers.has(p.contract_type)?['barrier']:[])]))||
           p.basis!=='stake'||p.duration_unit!=='t'||!Number.isSafeInteger(p.duration)||p.duration<1||p.duration>10||
           typeof p.underlying_symbol!=='string'||! /^\w{2,30}$/.test(p.underlying_symbol)||
           typeof p.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(p.currency)||(mode==='real'&&p.currency!=='USD')||
           typeof payload.price!=='number'||p.amount!==payload.price||p.amount<=0||p.amount>1000000||Math.round(p.amount*100)/100!==p.amount||
           (barriers.has(p.contract_type)&&(!/^[0-9]$/.test(p.barrier??'')||typeof p.barrier!=='string'||(p.contract_type==='DIGITOVER'&&p.barrier==='9')||(p.contract_type==='DIGITUNDER'&&p.barrier==='0'))))
            throw Error('Server master supports digit and barrier-free Rise/Fall orders with 1–10 ticks and two-decimal stakes only.');
        const currency=p.currency,price=payload.price;
        const body=JSON.parse(JSON.stringify({accountId,accountType:mode,simulated:false,operationId,payload,...(quote===undefined?{}:{quote}),...(entry===undefined?{}:{entry})}));
        let attempted=false;
        return async()=>{
            if(attempted||!current())throw purchaseError();
            attempted=true;
            let result;
            try{result=await post(fetcher,mode==='real'?'/api/copy-trading/real-master-order':'/api/copy-trading/manual-master-order',token,body,65000,broadcast);}
            catch{forgetLookup(key,lookup);throw purchaseError();}
            if(receiveCurrent()&&result?.success===false&&((quote!==undefined&&result.code==='MASTER_QUOTE_STALE')||(entry!==undefined&&result.code==='MASTER_ENTRY_STALE'))&&
               result.noPurchaseSent===true&&result.retryAllowed===false&&result.copyExecutionAuthorized===false&&
               result.operationId===operationId&&result.accountId===accountId&&result.accountType===mode&&result.currency===currency)
                throw Object.assign(Error('Broker quote or dispatch tick changed. No purchase sent.'),{staleSignal:true});
            if(!receiveCurrent()||result?.success!==true||result.purchaseResponseCorrelated!==true||result.retryAllowed!==false||
               result.copyExecutionAuthorized!==false||typeof result.brokerContractVerified!=='boolean'||result.operationId!==operationId||
               result.accountId!==accountId||result.accountType!==mode||result.currency!==currency||
               result.buyPrice!==price||!brokerId(result.contractId)||!brokerId(result.transactionId)){
                forgetLookup(key,lookup);
                throw purchaseError();
            }
            // Existing trader reporting receives the same minimal buy
            // acknowledgement shape; settlement still uses its own account stream.
            if(payoutReceipt)return {buy:{contract_id:result.contractId,buy_price:result.buyPrice,payout:result.buyPayout}};
            return botReceipt
                ? {buy:{contract_id:Number(result.contractId),transaction_id:Number(result.transactionId),buy_price:result.buyPrice}}
                : {buy:{contract_id:result.contractId,buy_price:result.buyPrice}};
        };
    }});
}

// Independently verify the actual account type before opting into either mode.
export async function resolveVerifiedUsdMasterRoute({broadcast,enabled,realEnabled,accountId,kind,getSessionToken,fetchAccounts,canSend,canReceive,fetcher=fetch}){
 if(enabled!=='true'&&realEnabled!=='true')return Object.freeze({kind:'direct',isCurrent:canSend});
 const token=getSessionToken();
 const verified=()=>!!token&&getSessionToken()===token&&canSend();
 if(!verified())throw Error('Trader account could not be verified. No purchase sent.');
 const accounts=await fetchAccounts(token);
 const matches=Array.isArray(accounts)?accounts.filter(a=>a?.account_id===accountId):[];
 if(!verified()||matches.length!==1||matches[0].currency!=='USD'||matches[0].account_type!==kind||!['demo','real'].includes(kind))
  throw Error('Trader account identity mismatch. No purchase sent.');
 if(!requiresManualMasterRoute({enabled,realEnabled,simulated:false,mode:kind}))
  return Object.freeze({kind:'direct',isCurrent:verified});
 const route=await resolveManualPurchaseRoute({broadcast,accountId,mode:kind,getSessionToken,canSend:verified,canReceive:()=>getSessionToken()===token&&canReceive(),fetcher});
 return route;
}

