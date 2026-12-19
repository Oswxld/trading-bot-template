// Shared explicit-mode normalization; demo is the default for existing callers.
import {prepareMasterEntry} from "./master-entry.mjs";
import {prepareMasterQuote} from "./master-quote.mjs";
const types=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const barriers=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export function normalizeManualMasterOrder({accountId,operationId,accountType,simulated,payload,quote,entry}={},expectedType='demo'){
 const p=payload?.parameters;
 if(!['demo','real'].includes(expectedType)||accountType!==expectedType||(expectedType==='real'&&p?.currency!=='USD')||simulated!==false||!exact(payload,['buy','price','parameters'])||payload.buy!=='1'||
 !types.has(p?.contract_type)||!exact(p,['amount','basis','contract_type','currency','duration','duration_unit','underlying_symbol',...(barriers.has(p.contract_type)?['barrier']:[])])||
 p.basis!=='stake'||p.duration_unit!=='t'||!Number.isSafeInteger(p.duration)||p.duration<1||p.duration>10||
 typeof p.underlying_symbol!=='string'||! /^\w{2,30}$/.test(p.underlying_symbol)||
 (barriers.has(p.contract_type)&&(typeof p.barrier!=='string'||! /^[0-9]$/.test(p.barrier)||(p.contract_type==='DIGITOVER'&&p.barrier==='9')||(p.contract_type==='DIGITUNDER'&&p.barrier==='0')))||
 typeof p.amount!=='number'||p.amount!==payload.price||
 !Number.isSafeInteger(Math.round(p.amount*100))||Math.round(p.amount*100)/100!==p.amount||p.amount<=0||p.amount>1000000||
 typeof p.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(p.currency))throw Error('MANUAL_MASTER_ORDER_UNSUPPORTED');
 if(quote!==undefined&&entry!==undefined)throw Error('MASTER_ENTRY_INVALID');
 const entryEvidence=entry===undefined?undefined:prepareMasterEntry(entry,payload).expected;
 const quoteEvidence=quote===undefined?undefined:prepareMasterQuote(quote,payload).expected;
 return Object.freeze({accountId,operationId,accountType,simulated,...(quoteEvidence?{quote:quoteEvidence}:{}),...(entryEvidence?{entry:entryEvidence}:{}),stakeMinor:Math.round(p.amount*100),expectedCurrency:p.currency,
 terms:Object.freeze({contractType:p.contract_type,market:p.underlying_symbol,duration:p.duration,...(barriers.has(p.contract_type)?{barrier:p.barrier}:{})})});
}
