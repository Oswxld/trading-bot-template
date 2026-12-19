import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { getAdminAuthUser } from '@/services/admin-supabase-auth';
import { isAdminTestSessionReady, getAdminTestBalances, TEST_DEMO_ID, TEST_REAL_ID } from '@/services/admin-test-kit';
import { isVerifiedSettlement } from '@/pages/bulk-trader/bulk-contract-monitor';
import { CONTRACTS, MATCH_CONTRACTS, validStake } from './over-under-model';
import { EXPLORER_FAMILIES } from './contract-intelligence';

// The only execution destination is the authenticated local mock. No OAuth
// token, real WebSocket, genuine account or live fallback is accepted.
export const paperAccount = () => {
 const owner=getAdminAuthUser()?.id,id=api_base.account_id,api=api_base.api;
 if(!owner||!(id===TEST_DEMO_ID||id===TEST_REAL_ID)||!isAdminTestSessionReady(api_base)||api?.isAdminSimulation!==true||api.simulatedAccountId!==id)return null;
 return {owner,id,api,mode:id===TEST_DEMO_ID?'demo':'real',currency:'USD',key:'paper-analysis:'+owner+':'+id};
};
export const samePaperAccount=(a,b)=>!!a&&!!b&&a.owner===b.owner&&a.id===b.id&&a.api===b.api;
export const paperBalance=a=>samePaperAccount(a,paperAccount())?Number(getAdminTestBalances()[a.id]):NaN;
export async function paperRequest(a,payload,allowed=()=>true){
 if(!samePaperAccount(a,paperAccount())||!allowed()||a.api.isAdminSimulation!==true)throw Error('Authenticated simulated account changed. No genuine order sent.');
 const reply=await a.api.send(payload);
 if(!samePaperAccount(a,paperAccount()))throw Error('Simulated session changed while awaiting the local response.');
 if(reply?.error)throw Error(reply.error.message||'Simulated request rejected');
 return reply;
}
export async function paperQuote(a,symbol,stake,c,allowed){return quotePaperCatalog(a,symbol,stake,c,allowed,[...CONTRACTS,...MATCH_CONTRACTS]);}
export async function paperRecoveryQuote(a,symbol,stake,c,allowed){return quotePaperCatalog(a,symbol,stake,c,allowed,Object.values(EXPLORER_FAMILIES).flat());}
async function quotePaperCatalog(a,symbol,stake,c,allowed,catalog){
 if(!/^[A-Za-z0-9_]{2,30}$/.test(symbol)||!catalog.some(x=>x.key===c?.key&&x.type===c.type&&x.barrier===c.barrier)||!validStake(stake))throw Error('Invalid paper quote');
 const p=(await paperRequest(a,{proposal:1,amount:stake,basis:'stake',contract_type:c.type,currency:'USD',duration:1,duration_unit:'t',underlying_symbol:symbol,...(c.barrier===null?{}:{barrier:String(c.barrier)})},allowed))?.proposal;
 const ask=Number(p?.ask_price),payout=Number(p?.payout);
 if(!p?.id||!Number.isFinite(ask)||ask<=0||ask>stake||!Number.isFinite(payout)||payout<=ask)throw Error('No valid simulated payout');
 return {key:c.key,symbol,currency:'USD',stake,ask,payout,id:String(p.id),at:Date.now()};
}
export const paperSettlement=(a,id,reply)=>{
 if(!samePaperAccount(a,paperAccount()))return null;
 const c=reply?.proposal_open_contract;
 if(!isVerifiedSettlement(c)||String(c.contract_id)!==String(id))return null;
 return {status:Number(c.profit)>=0?'won':'lost',profit:Number(c.profit),entrySpot:c.entry_spot??null,exitSpot:c.exit_spot??null};
};
export const paperCapacity=(r,balance)=>!Number.isFinite(balance)||!Number.isFinite(r.stake)||r.stake<=0?0:Math.max(0,Math.min(r.limit-r.purchased-(r.pending?1:0),(r.execution==='sequential'?1:r.cap)-r.open.size-(r.pending?1:0),Math.floor((Math.max(0,balance)-(r.pending?r.stake:0)+1e-9)/r.stake)));
export const paperStopReason=r=>r.purchased>=r.limit?'Maximum purchases reached':r.profit>=r.target?'Take-profit trigger reached':r.profit<=-r.loss?'Stop-loss trigger reached':r.streakLimit>0&&r.streak>=r.streakLimit?'Consecutive-loss limit reached':!r.sizing&&r.execution==='sequential'&&r.profit-r.stake < -r.loss-1e-8?'Next stake would exceed sequential stop loss':'';
