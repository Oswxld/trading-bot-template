import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {isAdminTestRequested,isAdminTestActive} from '@/services/admin-test-kit';
import {hasActiveBulkRun} from '../bulk-trader/bulk-request-safety';
import {overUnderRequest} from '../../features/digit-analyzer/services/over-under-rate-limit';
import {syncBrokerClock} from '../../features/digit-analyzer/services/over-under-order';
import {makeExplorerProposal,normalizeExplorerQuote} from '../../features/digit-analyzer/services/contract-intelligence';

/** A scan-only adapter: no proposal IDs survive normalization, and no order
 * methods are exposed. Never fall back to a simulated or different account. */
export function createSignalBrokerQuotePort(){
 if(isAdminTestRequested()||isAdminTestActive()||api_base.api?.isAdminSimulation)return null;
 const id=localStorage.getItem('active_loginid'),api=api_base.api,socket=api?.connection,currency=api_base.account_info?.currency;
 const valid=()=>!!id&&!!currency&&api_base.is_authorized&&api_base.account_id===id&&api_base.account_info?.loginid===id&&api_base.account_info?.currency===currency&&api_base.api===api&&api?.connection===socket&&socket?.readyState===1&&localStorage.getItem('active_loginid')===id&&!isAdminTestRequested()&&!isAdminTestActive()&&!api?.isAdminSimulation&&!api_base.is_running&&!hasActiveBulkRun(id);
 if(!valid())return null;
 return {currency,source:'broker',valid,
  clock:allowed=>syncBrokerClock({api,canSend:()=>valid()&&allowed()}),
  async quote(symbol,contract,stake,allowed){
   const canSend=()=>valid()&&allowed();if(!canSend())return null;
   const reply=await overUnderRequest(api,makeExplorerProposal(symbol,currency,stake,contract),canSend,10000,'scan');
   if(!canSend())return null;
   const q=normalizeExplorerQuote(reply,{symbol,currency,stake,contract});
   return q?{...q,duration:1,source:'broker'}:null;
  }
 };
}
