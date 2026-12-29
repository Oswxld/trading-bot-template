import {bulkCopySelected} from './copy-provider.mjs';
import {bulkModeEnabled,bulkMasterScope} from './bulk-master-context.mjs';
import {BULK_BROADCAST_WRITE} from './bulk-profile-queries.mjs';
import {masterConfig} from './master-identity.mjs';
const states={start:'active',pause:'paused',resume:'active',stop:'stopped'};
export const MASTER_BROKER_BROADCAST_READ=`select master_account_id,account_type,revision,action,state,changed_at from copy_trading_private.master_broker_broadcast
 where tenant_role=session_user and master_account_id=$1 and account_type=$2 order by revision desc limit 1`;
export const MASTER_BROKER_BROADCAST_WRITE=`insert into copy_trading_private.master_broker_broadcast(master_account_id,account_type,revision,action)
 values($1,$2,$3::integer,$4) returning master_account_id,account_type,revision,action,state,changed_at`;
export function dispatchConfigured(env,mode){
 if(bulkCopySelected(env)&&!bulkModeEnabled(env,mode))return false;
 return mode==='demo'?env.COPY_TRADING_DEMO_CONTROLS==='true'&&env.COPY_TRADING_DEMO_ORDER_DISPATCH==='true'&&env.COPY_TRADING_MASTER_DEMO_TRANSPORT==='true'&&env.COPY_TRADING_MANUAL_MASTER_ENDPOINT==='true':
 mode==='real'&&env.COPY_TRADING_REAL_CONTROLS==='true'&&env.COPY_TRADING_REAL_ORDER_DISPATCH==='true'&&env.COPY_TRADING_REAL_MASTER_TRANSPORT==='true'&&env.COPY_TRADING_REAL_MASTER_ENDPOINT==='true';
}
function parse(row,mode,master){
 if(!row||row.master_account_id!==master||row.account_type!==mode||!Number.isSafeInteger(row.revision)||row.revision<1||row.revision>2147483647||
 !Object.hasOwn(states,row.action)||states[row.action]!==row.state||!Number.isFinite(Date.parse(row.changed_at)))throw Error('MASTER_BROADCAST_UNVERIFIED');
 return {revision:row.revision,state:row.state,changedAt:new Date(row.changed_at).toISOString()};
}
export async function readMasterBroadcast({env,query,mode}){
 const master=masterConfig(env)?.[mode];
 if(!master)throw Error('MASTER_BROADCAST_UNAVAILABLE');
 const configured=dispatchConfigured(env,mode),managed=env.COPY_TRADING_MASTER_BROADCAST_CONTROLS==='true';
 if(!managed)return {configured,managed,state:configured?'active':'inactive',revision:0,changedAt:null};
 const {rows}=await query(MASTER_BROKER_BROADCAST_READ,[master,mode]);
 if(!Array.isArray(rows)||rows.length>1)throw Error('MASTER_BROADCAST_UNVERIFIED');
 return {configured,managed,...(rows.length?parse(rows[0],mode,master):{revision:0,state:'inactive',changedAt:null})};
}
export async function writeMasterBroadcast({env,query,mode,action,expectedRevision}){
 if(bulkCopySelected(env)&&bulkMasterScope(env)?.mode!==mode)throw Error('MASTER_BROADCAST_UNAVAILABLE');
 const prior=await readMasterBroadcast({env,query,mode});
 const allowed={inactive:['start'],active:['pause','stop'],paused:['resume','stop'],stopped:['start']};
 if(!prior.managed||!Number.isInteger(expectedRevision)||expectedRevision!==prior.revision||expectedRevision>=2147483647||
 !allowed[prior.state]?.includes(action)||(['start','resume'].includes(action)&&!prior.configured))throw Error('MASTER_BROADCAST_CONFLICT');
 const master=masterConfig(env)[mode],{rows}=await query(bulkCopySelected(env)?BULK_BROADCAST_WRITE:MASTER_BROKER_BROADCAST_WRITE,[master,mode,expectedRevision+1,action]);
 if(!Array.isArray(rows)||rows.length!==1)throw Error('MASTER_BROADCAST_UNVERIFIED');
 const next=parse(rows[0],mode,master);
 if(next.revision!==expectedRevision+1||next.state!==states[action])throw Error('MASTER_BROADCAST_UNVERIFIED');
 return {...prior,...next};
}
// Only enabled with the new, explicitly configured managed broadcast switch.
// No fresh consent is minted by the master. Pausing blocks unsent copies,
// without cancelling a purchase already submitted to Deriv.
export async function masterBroadcastGate({env,query,mode,receipt}){
 if(env.COPY_TRADING_MASTER_BROADCAST_CONTROLS!=='true')return ()=>Promise.resolve(true);
 const start=await readMasterBroadcast({env,query,mode});
 const eligible=s=>s.configured&&s.state==='active'&&s.revision===start.revision&&Date.parse(s.changedAt)<=(receipt.sentAt??receipt.observedAt);
 if(!eligible(start))return ()=>Promise.resolve(false);
 return async()=>{try{return eligible(await readMasterBroadcast({env,query,mode}));}catch{return false;}};
}

// Bind each managed master request to the broadcast the user joined.
// An old tab must not purchase into a different broadcast after stop/start.
export async function matchesBroadcastRevision({env,query,mode,revision}){
 if(env.COPY_TRADING_MASTER_BROADCAST_CONTROLS!=='true')return revision===null||revision==='0';
 if(typeof revision!=='string'||!(/^[1-9]\d{0,9}$/).test(revision))return false;
 const state=await readMasterBroadcast({env,query,mode});
 return state.configured&&state.state==='active'&&String(state.revision)===revision;
}
