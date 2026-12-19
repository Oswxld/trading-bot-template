// Internal read-only reconciliation. A known reference is not trade
// authorization or proof that this website originated the contract.
// Both broker account modes can be reconciled, but only against their own
// authenticated account and mode-specific socket. No buy request is sent.
import {masterConfig,validAccountId} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {getSocketUrl,readContractStatus} from './verify-master-purchase.mjs';
const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const BARRIERS=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const fail=code=>Object.assign(new Error(code),{code});
const identifier=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const brokerId=v=>Number.isSafeInteger(v)&&v>0?String(v):null;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
function minor(v){
 if(typeof v!=='string'||! /^-?(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(v))return null;
 const negative=v.startsWith('-'),[w,f='']=(negative?v.slice(1):v).split('.');
 const n=Number(w)*100+Number(f.padEnd(2,'0'));
 return n<=100000000?(negative?-n:n):null;
}
export async function verifyFollowerContract({accountId,accountType,accessToken,reference}={}, {env=process.env,fetcher=fetch,socketFactory,clock=Date.now}={}){
 const config=masterConfig(env),r=reference;
 const now=Math.floor(clock()/1000);
 if(!config||!['demo','real'].includes(accountType)||!validAccountId(accountId)||Object.values(config).some(id=>id.toUpperCase()===accountId.toUpperCase())||
 !r||r.accountId!==accountId||r.accountType!==accountType||!identifier(r.contractId)||!identifier(r.transactionId)||
 typeof r.currency!=='string'||! /^[A-Z0-9]{2,12}$/.test(r.currency)||!int(r.stakeMinor,1,100000000)||
 !TYPES.has(r.contractType)||typeof r.market!=='string'||! /^[A-Za-z0-9_]{1,40}$/.test(r.market)||
 !int(r.earliestPurchase,1,now+2)||!int(r.latestPurchase,r.earliestPurchase,now+2)||r.latestPurchase-r.earliestPurchase>30||
 (BARRIERS.has(r.contractType)?typeof r.barrier!=='string'||! /^[0-9]$/.test(r.barrier)||(r.contractType==='DIGITOVER'&&r.barrier==='9')||(r.contractType==='DIGITUNDER'&&r.barrier==='0'):r.barrier!=null))throw fail('FOLLOWER_REFERENCE_INVALID');
 // Snapshot all validated fields before awaiting broker I/O.
 const expected=Object.freeze({accountId,accountType,contractId:r.contractId,transactionId:r.transactionId,currency:r.currency,
 stakeMinor:r.stakeMinor,contractType:r.contractType,market:r.market,barrier:r.barrier??null,earliestPurchase:r.earliestPurchase,latestPurchase:r.latestPurchase});
 const owned=await verifyFollowerAccountOwnership({accountId,accountType,accessToken},{fetcher,requireCurrency:true});
 if(owned.currency!==expected.currency)throw fail('FOLLOWER_CONTRACT_UNVERIFIED');
 const url=await getSocketUrl(accountId,accessToken,accountType,fetcher);
 const c=await readContractStatus(url,expected.contractId,{socketFactory});
 if(brokerId(c?.contract_id)!==expected.contractId||brokerId(c.transaction_ids?.buy)!==expected.transactionId||
 c.currency!==expected.currency||minor(c.buy_price)!==expected.stakeMinor||c.contract_type!==expected.contractType||
 c.underlying_symbol!==expected.market||!int(c.purchase_time,expected.earliestPurchase,expected.latestPurchase)||
 (expected.barrier!==null&&c.barrier!==expected.barrier))throw fail('FOLLOWER_CONTRACT_UNVERIFIED');
 const common={accountId,accountType,contractId:expected.contractId,transactionId:expected.transactionId,
 currency:expected.currency,stakeMinor:expected.stakeMinor,market:expected.market,contractType:expected.contractType,purchaseTime:c.purchase_time,
 brokerContractVerified:true,websiteOriginVerified:false,fullParametersVerified:false,executionAuthorized:false,retryAllowed:false};
 if(c.is_sold===0&&c.status==='open'&&c.transaction_ids?.sell==null)return Object.freeze({...common,state:'open',settlementVerified:false});
 const sellId=brokerId(c.transaction_ids?.sell),sale=minor(c.sell_price),profit=minor(c.profit);
 if(c.is_sold===1&&['sold','won','lost'].includes(c.status)&&sellId&&sellId!==expected.transactionId&&sale!==null&&sale>=0&&profit!==null&&
 profit===sale-expected.stakeMinor&&(c.status!=='won'||profit>0)&&(c.status!=='lost'||profit<0))
  return Object.freeze({...common,state:'settled',settlementVerified:true,status:c.status,sellTransactionId:sellId,sellPriceMinor:sale,profitMinor:profit});
 return Object.freeze({...common,state:'reconciliation_required',settlementVerified:false});
}
