// Future server-owned transport callbacks only. Never expose recordSent or
// acceptReceived as browser-callable endpoints. Paper writes are inert.
import {createMasterTransportCorrelator} from './master-transport-correlation.mjs';
import {verifyMasterPurchase} from './verify-master-purchase.mjs';
import {listPaperFollowerCandidates} from './paper-follower-routing.mjs';
import {recordPaperCopy} from './paper-copy-store.mjs';

const summary=(state,counts={})=>Object.freeze({state,paperOnly:true,executionAuthorized:false,
 websiteOriginVerified:false,fullParametersVerified:false,...counts});
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;

export function createMasterPaperPipeline({identity,getAccessToken,env=process.env,query,fetcher=fetch,socketFactory,clock=Date.now}={}){
 if(typeof getAccessToken!=='function'||typeof query!=='function')throw Error('PAPER_PIPELINE_UNAVAILABLE');
 const correlator=createMasterTransportCorrelator({identity,env,clock});
 const accountId=identity.accountId,currency=identity.currency;
 let closed=false,busy=false;
 function close(){closed=true;correlator.close();}
 function recordSent(request){return !closed&&correlator.recordSent(request);}
 async function acceptReceived(message){
  if(closed)return summary('closed');
  const receipt=correlator.acceptReceived(message);
  if(!receipt)return summary('unmatched');
  if(busy)return summary('busy_skipped');
  busy=true;
  const counts={candidates:0,recorded:0,duplicates:0,skipped:0,unknown:0,unprocessed:0};
  let token;
  try{
   token=getAccessToken();
   if(typeof token!=='string'||!TOKEN.test(token))return summary('session_unavailable',counts);
   const current=()=>!closed&&getAccessToken()===token;
   const master=await verifyMasterPurchase({accountId,accessToken:token,hint:receipt.hint},{env,fetcher,socketFactory,clock});
   if(!current())return summary('session_changed',counts);
   if(master.accountId!==accountId||master.accountType!=='demo'||master.currency!==currency||
    master.brokerContractVerified!==true||master.executionAuthorized!==false)return summary('verification_failed',counts);
   // Match purchase time to the observed request interval, allowing the
   // broker's integer-second timestamp and a small clock tolerance.
   if(master.purchaseTime*1000<receipt.sentAt-2000||master.purchaseTime*1000>receipt.observedAt+2000)return summary('verification_failed',counts);
   const followers=await listPaperFollowerCandidates(master,{env,query,clock});
   counts.candidates=followers.length;
   const terms=receipt.hint.parameters;
   for(let i=0;i<followers.length;i++){
    if(!current()){counts.unprocessed=followers.length-i;return summary('session_changed',counts);}
    try{
     const result=await recordPaperCopy({master,follower:followers[i],terms},{env,query,clock});
     if(result.state==='paper_recorded')counts.recorded++;
     else if(result.state==='duplicate')counts.duplicates++;
     else if(result.state==='skipped')counts.skipped++;
     else counts.unknown++;
    }catch{counts.unknown++;}
   }
   if(!current())return summary('session_changed',counts);
   return summary(counts.unknown?'partial_unknown':'paper_complete',counts);
  }catch{return summary('pipeline_unavailable',counts);}
  finally{busy=false;token=undefined;}
 }
 return Object.freeze({recordSent,acceptReceived,close});
}
