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
async function post(fetcher,path,token,body,timeoutMs){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
        const response=await fetcher(path,{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
        if(!response.ok)throw Error('REQUEST_UNCONFIRMED');
        return await response.json();
    }finally{clearTimeout(timer);}
}
export const requiresManualMasterRoute=({enabled,realEnabled,simulated,mode})=>!simulated&&((mode==='demo'&&enabled==='true')||(mode==='real'&&realEnabled==='true'));

export async function resolveManualPurchaseRoute({accountId,getSessionToken,canSend,canReceive=canSend,fetcher=fetch,mode='demo'}){
    const token=getSessionToken();
    const current=()=>canSend()&&getSessionToken()===token;
    const receiveCurrent=()=>canReceive()&&getSessionToken()===token;
    if(!['real','demo'].includes(mode)||typeof token!=='string'||!tokenPattern.test(token)||!current()||typeof accountId!=='string'||!accountId||/_ADMIN_TEST$/i.test(accountId))throw routeError(mode);
    let role;
    try{role=await post(fetcher,'/api/copy-trading/role',token,{accountId},12000);}catch{throw routeError(mode);}
    if(!current()||role?.success!==true||role.enabled!==true||role.executionEnabled!==false||
       role.accountType!==mode||role.accountId!==accountId||!['follower','master'].includes(role.role))throw routeError(mode);
    // Only a freshly verified follower has a direct route here. A master
    // with a stopped/misconfigured endpoint is blocked rather than downgraded.
    const routeEnabled=mode==='real'?role.manualRealMasterOrderEnabled:role.manualMasterOrderEnabled;
    if(role.role==='follower'&&routeEnabled===false)return Object.freeze({kind:'direct',isCurrent:current});
    if(role.role!=='master'||routeEnabled!==true)throw routeError(mode);
    return Object.freeze({kind:'server',isCurrent:current,quoteEnabled:role.analysisMasterQuoteEnabled===true,prepare(payload,operationId,quote=undefined,{botReceipt=false,entry=undefined,payoutReceipt=false}={}){
        const p=payload?.parameters;
        if(entry!==undefined&&(quote!==undefined||!exactFields(entry,['tickEpoch'])||!Number.isSafeInteger(entry.tickEpoch)||entry.tickEpoch<1||p?.contract_type!=='DIGITMATCH'||p.duration!==1))throw Error('Invalid master entry deadline. No purchase sent.');
        if(quote!==undefined&&role.analysisMasterQuoteEnabled!==true)throw routeError(mode);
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
            try{result=await post(fetcher,mode==='real'?'/api/copy-trading/real-master-order':'/api/copy-trading/manual-master-order',token,body,65000);}catch{throw purchaseError();}
            if(receiveCurrent()&&result?.success===false&&((quote!==undefined&&result.code==='MASTER_QUOTE_STALE')||(entry!==undefined&&result.code==='MASTER_ENTRY_STALE'))&&
               result.noPurchaseSent===true&&result.retryAllowed===false&&result.copyExecutionAuthorized===false&&
               result.operationId===operationId&&result.accountId===accountId&&result.accountType===mode&&result.currency===currency)
                throw Object.assign(Error('Broker quote or dispatch tick changed. No purchase sent.'),{staleSignal:true});
            if(!receiveCurrent()||result?.success!==true||result.purchaseResponseCorrelated!==true||result.retryAllowed!==false||
               result.copyExecutionAuthorized!==false||typeof result.brokerContractVerified!=='boolean'||result.operationId!==operationId||
               result.accountId!==accountId||result.accountType!==mode||result.currency!==currency||
               result.buyPrice!==price||!brokerId(result.contractId)||!brokerId(result.transactionId))throw purchaseError();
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
export async function resolveVerifiedUsdMasterRoute({enabled,realEnabled,accountId,kind,getSessionToken,fetchAccounts,canSend,canReceive,fetcher=fetch}){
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
 const route=await resolveManualPurchaseRoute({accountId,mode:kind,getSessionToken,canSend:verified,canReceive:()=>getSessionToken()===token&&canReceive(),fetcher});
 return route;
}

