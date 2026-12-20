// Phase 6A: pure paper-only planning. No socket, API, token, database or
// purchase capability. Never pass the result to a real broker order adapter.
// A browser hint and broker lookup do not prove website origin or full terms.
import {createHash} from 'node:crypto';
import {masterConfig,validAccountId} from './master-identity.mjs';
import {validateCopySettings} from '../../src/services/copy-trading-settings.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CURRENCY=/^[A-Z0-9]{2,12}$/;
const SYMBOL=/^[A-Za-z0-9_]{1,40}$/;
const ID=/^[1-9]\d{0,15}$/;
const DIGITS=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const BARRIER_TYPES=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const skip=reason=>Object.freeze({state:'skipped',reason,paperOnly:true,executionAuthorized:false});
const safeId=v=>typeof v==='string'&&ID.test(v)&&Number.isSafeInteger(Number(v));
const minor=v=>{
 if(typeof v!=='string'||! /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(v))return null;
 const [whole,fraction='']=v.split('.');
 const n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return Number.isSafeInteger(n)&&n>0&&n<=100000000?n:null;
};
const decimal=n=>`${Math.floor(n/100)}.${String(n%100).padStart(2,'0')}`;
export function planPaperCopy({master,follower,terms,siteId,now=Date.now(),env=process.env}={}){
 const config=masterConfig(env);
 if(!config||typeof siteId!=='string'||! /^ct_[a-z0-9_]{1,59}$/.test(siteId))return skip('SITE_NOT_CONFIGURED');
 // Even a valid real account is never eligible in this paper-only phase.
 if(master?.accountType!=='demo'||follower?.accountType!=='demo')return skip('DEMO_ONLY');
 if(master.accountId!==config.demo||!validAccountId(follower.accountId)||[config.demo,config.real].some(id=>id.toUpperCase()===follower.accountId.toUpperCase())||follower.masterAccountId!==master.accountId)return skip('ACCOUNT_MISMATCH');
 if(master.brokerContractVerified!==true||master.executionAuthorized!==false||!safeId(master.contractId)||!safeId(master.transactionId))return skip('UNVERIFIED_MASTER_PURCHASE');
 const purchaseTime=master.purchaseTime;
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(purchaseTime)||purchaseTime<=0||now-purchaseTime*1000< -2000||now-purchaseTime*1000>30000)return skip('STALE_PURCHASE');
 if(follower.state!=='pending'||follower.executionAuthorized!==false||!UUID.test(follower.recordId??'')||!Number.isSafeInteger(follower.revision)||follower.revision<1)return skip('FOLLOWER_NOT_READY');
 if(typeof master.currency!=='string'||!CURRENCY.test(master.currency)||follower.currency!==master.currency)return skip('CURRENCY_MISMATCH');
 // Initial subset: stake-basis tick digit options only. Terms are hypothetical
 // inputs for paper planning and must agree with the verified subset.
 if(!terms||!DIGITS.has(terms.contractType)||terms.contractType!==master.contractType||typeof terms.market!=='string'||!SYMBOL.test(terms.market)||terms.market!==master.market||terms.basis!=='stake'||terms.durationUnit!=='t'||!Number.isSafeInteger(terms.duration)||terms.duration<1||terms.duration>10)return skip('UNSUPPORTED_TERMS');
 const needsBarrier=BARRIER_TYPES.has(terms.contractType);
 if(needsBarrier?(typeof terms.barrier!=='string'||! /^[0-9]$/.test(terms.barrier)||(terms.contractType==='DIGITOVER'&&terms.barrier==='9')||(terms.contractType==='DIGITUNDER'&&terms.barrier==='0')):terms.barrier!=null)return skip('INVALID_BARRIER');
 if(typeof master.buyPrice!=='number'||!Number.isFinite(master.buyPrice))return skip('INVALID_MASTER_STAKE');
 const masterStake=minor(String(master.buyPrice));
 const checked=validateCopySettings(follower.settings);
 if(masterStake===null||!checked.ok)return skip('INVALID_SETTINGS_OR_STAKE');
 const s=checked.settings;
 let stake;
 if(s.mode==='fixed')stake=minor(s.fixedStake);
 else if(s.mode==='exact')stake=masterStake;
 else stake=Math.floor(masterStake*minor(s.multiplier)/100);
 // Do not silently clamp a stake above the follower's chosen cap.
 if(!Number.isSafeInteger(stake)||stake<1||stake>minor(s.maxStake)||stake>minor(s.stopLoss))return skip('STAKE_LIMIT');
 // Identity intentionally excludes settings revision: changing preferences
 // must not generate a second intent for the same master trade and follower.
 // This is only a deterministic key, NOT a durable duplicate reservation.
 const intentId=createHash('sha256').update(JSON.stringify(['paper-copy-v1',siteId,master.accountId,master.accountType,master.contractId,follower.accountId])).digest('hex');
 return Object.freeze({state:'paper_planned',paperOnly:true,executionAuthorized:false,intentId,
  masterContractId:master.contractId,masterTransactionId:master.transactionId,accountId:follower.accountId,accountType:'demo',recordId:follower.recordId,settingsRevision:follower.revision,
  currency:follower.currency,stake:decimal(stake),terms:Object.freeze({contractType:terms.contractType,market:terms.market,basis:'stake',duration:terms.duration,durationUnit:'t',...(needsBarrier?{barrier:terms.barrier}:{})}),
  websiteOriginVerified:false,fullParametersVerified:false,riskReserved:false});
}
