// Read-only dashboard projections. No credential material in any report query.
import {masterConfig,validAccountId} from './master-identity.mjs';
import {readMasterBroadcast} from './broker-master-broadcast.mjs';
const summaries=new Map(),followers=new Map(),transactions=new Map();
for(const mode of ['demo','real']){
 const prefix='copy_trading_private.'+mode+'_copy_';
 const enrolled=`select distinct on(c.account_id) c.tenant_role,c.record_id,c.account_id,c.currency,c.state,c.consent_at,
 s.revision as settings_revision,s.sizing_mode,s.fixed_stake_minor,s.multiplier_minor,s.max_stake_minor,
 r.state as permission_state,r.settings_revision as consent_settings_revision,r.consent_version,
 coalesce(b.revision,0) as share_revision,coalesce(b.allowed,false) and c.state='pending' as balance_shared
 from copy_trading_private.follower_credentials c
 left join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 left join lateral(select state,settings_revision,consent_version from ${prefix}controls
  where tenant_role=c.tenant_role and record_id=c.record_id order by revision desc limit 1) r on true
 left join lateral(select revision,allowed from copy_trading_private.follower_balance_shares
  where tenant_role=c.tenant_role and record_id=c.record_id order by revision desc limit 1) b on true
 where c.tenant_role=session_user and c.account_type='${mode}' and c.master_account_id=$1 and ($2::text is null or c.account_id=$2)
 order by c.account_id,(c.state='pending') desc,c.consent_at desc,c.record_id desc`;
 const active=`state='pending' and permission_state='active' and settings_revision=consent_settings_revision and consent_version='${mode}-copy-consent-v1'`;
 const ledger=`select o.order_id,o.follower_account_id,o.market,o.contract_type,o.duration_ticks,o.barrier,o.stake_minor,o.master_contract_id,
 o.reserved_at,b.contract_id,b.purchase_at,z.profit_minor,z.recorded_at as settled_at
 from ${prefix}orders o
 left join ${prefix}receipts b on b.tenant_role=o.tenant_role and b.order_id=o.order_id
 left join ${prefix}settlements z on z.tenant_role=o.tenant_role and z.order_id=o.order_id
 where o.tenant_role=session_user and o.master_account_id=$1 and o.currency='USD' and ($2::text is null or o.follower_account_id=$2)`;
 summaries.set(mode,`with enrolled as (${enrolled}),ledger as (${ledger}),
 running as (select coalesce(sum(profit_minor) over(order by settled_at,order_id rows unbounded preceding),0) as pl,settled_at,order_id
 from ledger where profit_minor is not null),
 drawdowns as (select greatest(0,max(pl) over(order by settled_at,order_id rows unbounded preceding))-pl as amount from running)
 select (select count(*)::text from enrolled where state='pending') as followers,
 (select count(*)::text from enrolled where ${active}) as active_followers,
 count(contract_id)::text as copied,count(*) filter(where contract_id is not null and profit_minor is null)::text as open,
 count(*) filter(where contract_id is null)::text as unresolved,count(profit_minor)::text as settled,
 count(*) filter(where profit_minor>0)::text as won,count(*) filter(where profit_minor<0)::text as lost,
 coalesce(sum(stake_minor) filter(where contract_id is not null),0)::text as stake_minor,
 coalesce(sum(profit_minor),0)::text as profit_minor,
 coalesce(sum(profit_minor) filter(where profit_minor>0),0)::text as gross_profit_minor,
 coalesce(-sum(profit_minor) filter(where profit_minor<0),0)::text as gross_loss_minor,
 coalesce((select max(amount) from drawdowns),0)::text as max_drawdown_minor
 from ledger`);
 followers.set(mode,`with enrolled as (${enrolled}),ledger as (${ledger}),filtered as (
 select * from enrolled where position(lower($3) in lower(account_id))>0
 ), page as (select *,count(*) over()::text as matching from filtered order by account_id offset $4::integer limit 25),
 stats as (select follower_account_id,count(contract_id)::text as copied,coalesce(sum(profit_minor),0)::text as profit_minor from ledger
 where follower_account_id in(select account_id from page) group by follower_account_id)
 select p.account_id,p.currency,p.state,p.permission_state,p.settings_revision,p.consent_settings_revision,p.sizing_mode,
 p.fixed_stake_minor,p.multiplier_minor,p.max_stake_minor,p.share_revision,p.balance_shared,p.matching,
 coalesce(p.state='pending' and p.permission_state='active' and p.settings_revision=p.consent_settings_revision and p.consent_version='${mode}-copy-consent-v1',false) as active,
 coalesce(s.copied,'0') as copied,coalesce(s.profit_minor,'0') as profit_minor
 from page p left join stats s on s.follower_account_id=p.account_id order by p.account_id`);
 transactions.set(mode,`with ledger as (${ledger}) select order_id,follower_account_id,market,contract_type,duration_ticks,barrier,stake_minor,master_contract_id,reserved_at,
 contract_id,purchase_at,profit_minor,settled_at,count(*) over()::text as total
 from ledger order by reserved_at desc,order_id desc offset $3::integer limit 50`);
}
export const DEMO_DASHBOARD_SUMMARY=summaries.get('demo'),REAL_DASHBOARD_SUMMARY=summaries.get('real');
export const DEMO_DASHBOARD_FOLLOWERS=followers.get('demo'),REAL_DASHBOARD_FOLLOWERS=followers.get('real');
export const DEMO_DASHBOARD_TRADES=transactions.get('demo'),REAL_DASHBOARD_TRADES=transactions.get('real');
const number=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>{
 const n=typeof v==='string'&&/^-?\d+$/.test(v)?Number(v):v;
 if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('DASHBOARD_ROW_INVALID');return n;
};
const date=v=>{if(v==null)return null;if(!Number.isFinite(Date.parse(v)))throw Error('DASHBOARD_ROW_INVALID');return new Date(v).toISOString();};
const id=v=>{if(!validAccountId(v))throw Error('DASHBOARD_ROW_INVALID');return v;};
const currency=v=>{if(typeof v!=='string'||! /^[A-Z0-9]{2,12}$/.test(v))throw Error('DASHBOARD_ROW_INVALID');return v;};
function summary(r){
 if(!r)throw Error('DASHBOARD_ROW_INVALID');
 return {followers:number(r.followers),activeFollowers:number(r.active_followers),copied:number(r.copied),open:number(r.open),unresolved:number(r.unresolved),
 settled:number(r.settled),won:number(r.won),lost:number(r.lost),stakeMinor:number(r.stake_minor),profitMinor:number(r.profit_minor,-Number.MAX_SAFE_INTEGER),
 grossProfitMinor:number(r.gross_profit_minor),grossLossMinor:number(r.gross_loss_minor),maxDrawdownMinor:number(r.max_drawdown_minor)};
}
function follower(r,mode){
 if(!['pending','revoked'].includes(r.state)||typeof r.active!=='boolean'||typeof r.balance_shared!=='boolean')throw Error('DASHBOARD_ROW_INVALID');
 return {accountId:id(r.account_id),accountType:mode,currency:currency(r.currency),state:r.state==='revoked'?'revoked':r.active?'active':r.permission_state==='paused'?'paused':r.permission_state==='stopped'?'stopped':r.permission_state==='active'?'settings_changed':'inactive',
 stakeMode:['fixed','exact','multiplier'].includes(r.sizing_mode)?r.sizing_mode:null,fixedStakeMinor:r.fixed_stake_minor==null?null:number(r.fixed_stake_minor),multiplierMinor:r.multiplier_minor==null?null:number(r.multiplier_minor),
 maxStakeMinor:r.max_stake_minor==null?null:number(r.max_stake_minor),copied:number(r.copied),profitMinor:number(r.profit_minor,-Number.MAX_SAFE_INTEGER),
 balanceShared:r.balance_shared,shareRevision:number(r.share_revision)};
}
function trade(r){
 if(typeof r.order_id!=='string'||!/^[a-f0-9-]{36}$/.test(r.order_id)||typeof r.market!=='string'||! /^\w{1,40}$/.test(r.market)||
 !['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT'].includes(r.contract_type))throw Error('DASHBOARD_ROW_INVALID');
 return {orderId:r.order_id,accountId:id(r.follower_account_id),market:r.market,contractType:r.contract_type,duration:number(r.duration_ticks,1,10),barrier:r.barrier??null,
 stakeMinor:number(r.stake_minor,1),masterContractId:id(r.master_contract_id),contractId:r.contract_id==null?null:id(r.contract_id),reservedAt:date(r.reserved_at),purchaseAt:date(r.purchase_at),
 settledAt:date(r.settled_at),profitMinor:r.profit_minor==null?null:number(r.profit_minor,-100000000,100000000),
 state:r.contract_id==null?'unconfirmed':r.profit_minor==null?'confirmed':'settled'};
}
export async function readBrokerCopyDashboard({env,query,accountId,mode,role,search='',offset=0,tradeOffset=0}){
 const master=masterConfig(env)?.[mode],filter=role==='master'?null:accountId;
 if(!master||!validAccountId(accountId)||(role==='master'?accountId!==master:role!=='follower'||accountId===master))throw Error('DASHBOARD_FORBIDDEN');
 const args=[master,filter];
 const [s,f,t,b]=await Promise.all([
  query(summaries.get(mode),args),query(followers.get(mode),[...args,role==='master'?search:'',role==='master'?offset:0]),
  query(transactions.get(mode),[...args,tradeOffset]),readMasterBroadcast({env,query,mode})]);
 if(s.rows?.length!==1||!Array.isArray(f.rows)||f.rows.length>25||!Array.isArray(t.rows)||t.rows.length>50)throw Error('DASHBOARD_ROW_INVALID');
 const members=f.rows.map(r=>follower(r,mode)),activity=t.rows.map(trade);
 if(role==='follower'&&(members.length>1||[...members,...activity].some(r=>r.accountId!==accountId)))throw Error('DASHBOARD_FORBIDDEN');
 return {accountId,accountType:mode,role,ledgerCurrency:'USD',broadcast:b,summary:summary(s.rows[0]),followers:members,matchingFollowers:f.rows.length?number(f.rows[0].matching):0,
 activity,totalActivity:t.rows.length?number(t.rows[0].total):0,offset:role==='master'?offset:0,tradeOffset,asOf:new Date().toISOString()};
}
