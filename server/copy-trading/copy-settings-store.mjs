// Server-only persistence; no tokens are stored here, and no trade can be
// enabled by saving preferences. All writes are fixed SQL and revision-bound.
import {validateCopySettings,COPY_SETTINGS_VERSION} from '../../src/services/copy-trading-settings.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CURRENCY=/^[A-Z0-9]{2,12}$/;
const cols='settings_version,revision,sizing_mode,fixed_stake_minor,multiplier_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor,updated_at';
const parent="c.record_id=$1::uuid and c.account_id=$2 and c.account_type=$3 and c.currency=$4 and c.tenant_role=session_user and c.state='pending' and not c.execution_enabled";
export const COPY_SETTINGS_READ=`select c.record_id,c.currency,${cols.split(',').map(x=>'s.'+x).join(',')}
 from copy_trading_private.follower_credentials c
 left join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 where ${parent}`;
export const COPY_SETTINGS_INSERT=`insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,multiplier_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 select c.record_id,$5::text,$6::integer,$7::integer,$8::integer,$9::integer,$10::integer,$11::integer
 from copy_trading_private.follower_credentials c where ${parent}
 on conflict (tenant_role,record_id) do nothing
 returning record_id,${cols}`;
export const COPY_SETTINGS_UPDATE=`update copy_trading_private.follower_settings s set
 sizing_mode=$5::text,fixed_stake_minor=$6::integer,multiplier_minor=$7::integer,max_stake_minor=$8::integer,
 max_concurrent=$9::integer,stop_loss_minor=$10::integer,take_profit_minor=$11::integer,revision=s.revision+1
 from copy_trading_private.follower_credentials c
 where ${parent} and s.tenant_role=c.tenant_role and s.record_id=c.record_id and s.revision=$12::integer
 returning s.record_id,${cols.split(',').map(x=>'s.'+x).join(',')}`;
const minor=value=>value===null?null:Number(value.replace('.',''));
function decimal(value){
 if(value===null)return null;
 if(!Number.isSafeInteger(value)||value<1)throw fail('SETTINGS_OUTCOME_UNKNOWN');
 return `${Math.floor(value/100)}.${String(value%100).padStart(2,'0')}`;
}
async function identity(args,query,fetcher){
 if(typeof query!=='function')throw fail('SETTINGS_STORE_UNAVAILABLE');
 if(typeof args?.recordId!=='string'||!UUID.test(args.recordId))throw fail('BAD_REQUEST');
 const {currency}=await verifyFollowerAccountOwnership(args,{fetcher,requireCurrency:true});
 return {recordId:args.recordId,accountId:args.accountId,accountType:args.accountType,currency};
}
const parameters=id=>[id.recordId,id.accountId,id.accountType,id.currency];
function resultFor(row,id,expectedRevision){
 if(!row||row.record_id!==id.recordId||row.settings_version!==COPY_SETTINGS_VERSION||
 !Number.isSafeInteger(row.revision)||row.revision<1||row.revision>2147483647||
 (expectedRevision!==undefined&&row.revision!==expectedRevision)||!Number.isFinite(Date.parse(row.updated_at)))throw fail('SETTINGS_OUTCOME_UNKNOWN');
 const checked=validateCopySettings({mode:row.sizing_mode,fixedStake:decimal(row.fixed_stake_minor),multiplier:decimal(row.multiplier_minor),
 maxStake:decimal(row.max_stake_minor),maxConcurrent:row.max_concurrent,stopLoss:decimal(row.stop_loss_minor),takeProfit:decimal(row.take_profit_minor)});
 if(!checked.ok)throw fail('SETTINGS_OUTCOME_UNKNOWN');
 return Object.freeze({...id,revision:row.revision,settingsVersion:COPY_SETTINGS_VERSION,settings:checked.settings,updatedAt:new Date(row.updated_at).toISOString(),executionAuthorized:false});
}
export async function readFollowerSettings(args,{query,fetcher=fetch}={}){
 const id=await identity(args,query,fetcher);
 let result;
 try{result=await query(COPY_SETTINGS_READ,parameters(id));}catch{throw fail('SETTINGS_STORE_UNAVAILABLE');}
 const rows=result?.rows;
 if(Array.isArray(rows)&&rows.length===0)throw fail('SETTINGS_ENROLLMENT_UNAVAILABLE');
 if(!Array.isArray(rows)||rows.length!==1||rows[0]?.record_id!==id.recordId||rows[0].currency!==id.currency)throw fail('SETTINGS_OUTCOME_UNKNOWN');
 if(rows[0].revision===null&&cols.split(',').every(k=>rows[0][k]===null))return Object.freeze({...id,revision:0,settingsVersion:COPY_SETTINGS_VERSION,settings:null,executionAuthorized:false});
 return resultFor(rows[0],id);
}
export async function saveFollowerSettings(args,{query,fetcher=fetch}={}){
 const revision=args?.expectedRevision;
 if(!Number.isSafeInteger(revision)||revision<0||revision>=2147483647||typeof args?.currency!=='string'||!CURRENCY.test(args.currency))throw fail('BAD_REQUEST');
 const checked=validateCopySettings(args.settings);
 if(!checked.ok)throw fail('INVALID_COPY_SETTINGS');
 const id=await identity(args,query,fetcher);
 if(id.currency!==args.currency)throw fail('SETTINGS_CURRENCY_MISMATCH');
 const s=checked.settings,values=[...parameters(id),s.mode,minor(s.fixedStake),minor(s.multiplier),minor(s.maxStake),s.maxConcurrent,minor(s.stopLoss),minor(s.takeProfit)];
 if(revision>0)values.push(revision);
 let result;
 try{result=await query(revision===0?COPY_SETTINGS_INSERT:COPY_SETTINGS_UPDATE,values);}catch{throw fail('SETTINGS_OUTCOME_UNKNOWN');}
 const rows=result?.rows;
 if(Array.isArray(rows)&&rows.length===0)throw fail('SETTINGS_CONFLICT');
 if(!Array.isArray(rows)||rows.length!==1)throw fail('SETTINGS_OUTCOME_UNKNOWN');
 const saved=resultFor(rows[0],id,revision+1);
 if(Object.keys(s).some(k=>saved.settings[k]!==s[k]))throw fail('SETTINGS_OUTCOME_UNKNOWN');
 return saved;
}
