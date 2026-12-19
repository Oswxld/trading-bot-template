// Fixed, tenant-scoped SQL. Profile changes never grant trade consent.
const cols='master_id::text as master_id,account_id,account_type,currency,display_name,active,accepting_followers,is_default';
const own='tenant_role=session_user and account_id=$1 and account_type=$2';
const stopped=`coalesce((select b.state from copy_trading_private.master_broker_broadcast b
 where b.tenant_role=session_user and b.master_account_id=$1 and b.account_type=$2 order by b.revision desc limit 1),'stopped')='stopped'`;
export const BULK_PROFILE_READ=`select ${cols} from copy_trading_private.master_profiles where ${own}`;
export const BULK_PROFILE_LIST=`select ${cols} from copy_trading_private.master_profiles
 where tenant_role=session_user and account_type=$1 and currency=$2 and active and accepting_followers
 and (position(lower($3) in lower(display_name))>0 or position(lower($3) in lower(account_id))>0)
 order by is_default desc,lower(display_name),account_id offset $4::integer limit 26`;
export const BULK_RELATIONSHIP_READ=`select c.record_id::text,c.account_id,c.account_type,c.currency,c.master_account_id,c.consent_at,
 m.master_id::text,m.currency as master_currency,m.display_name,m.active,m.accepting_followers,m.is_default
 from copy_trading_private.follower_credentials c join copy_trading_private.master_profiles m
 on m.tenant_role=c.tenant_role and m.account_type=c.account_type and m.account_id=c.master_account_id
 where c.tenant_role=session_user and c.account_id=$1 and c.account_type=$2 and c.state='pending' limit 2`;
export const BULK_PROFILE_REGISTER=`insert into copy_trading_private.master_profiles(account_id,account_type,currency,display_name)
 values($1,$2,$3,$4)
 on conflict(tenant_role,account_type,account_id) do update set active=true,accepting_followers=false,display_name=excluded.display_name
 where not master_profiles.active and master_profiles.currency=$3 and ${stopped}
 returning ${cols}`;
export const BULK_PROFILE_UPDATE=`update copy_trading_private.master_profiles set display_name=$3,accepting_followers=$4
 where ${own} and active returning ${cols}`;
export const BULK_PROFILE_DEACTIVATE=`update copy_trading_private.master_profiles set active=false,accepting_followers=false
 where ${own} and active and ${stopped} returning ${cols}`;
export const BULK_BROADCAST_WRITE=`insert into copy_trading_private.master_broker_broadcast(master_account_id,account_type,revision,action)
 select account_id,account_type,$3::integer,$4::text from copy_trading_private.master_profiles where ${own} and active
 returning master_account_id,account_type,revision,action,state,changed_at`;
// Inside the database adapter's transaction; matches the existing broadcast
// trigger lock. Acquiring it in a separate statement avoids stale snapshots
// when activation/deactivation races a broadcast mutation.
export const BULK_PROFILE_LOCK=`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
 'master-broker-broadcast:'||session_user||':'||$2::text||':'||$1::text,0))`;
