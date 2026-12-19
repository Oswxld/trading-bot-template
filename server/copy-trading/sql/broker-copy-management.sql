-- Private append-only management preferences. Apply after credential and copy schemas.
begin;
create table copy_trading_private.master_broker_broadcast (
 tenant_role name not null default session_user,
 master_account_id text not null check(master_account_id ~ '^[A-Za-z0-9_-]{1,128}$' and master_account_id !~* '_ADMIN_TEST$'),
 account_type text not null check(account_type in ('demo','real')),
 revision integer not null check(revision between 1 and 2147483647),
 action text not null check(action in ('start','pause','resume','stop')),
 state text not null check(state in ('active','paused','stopped')),
 changed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,master_account_id,account_type,revision)
);
alter table copy_trading_private.master_broker_broadcast enable row level security;
alter table copy_trading_private.master_broker_broadcast force row level security;
revoke all on copy_trading_private.master_broker_broadcast from public;
grant select on copy_trading_private.master_broker_broadcast to copy_trading_store;
grant insert(master_account_id,account_type,revision,action) on copy_trading_private.master_broker_broadcast to copy_trading_store;
create policy master_broker_broadcast_read on copy_trading_private.master_broker_broadcast for select to copy_trading_store using(tenant_role=session_user);
create policy master_broker_broadcast_insert on copy_trading_private.master_broker_broadcast for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name);
create function copy_trading_private.apply_master_broker_broadcast()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare prior copy_trading_private.master_broker_broadcast%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then raise exception 'restricted context required' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('master-broker-broadcast:'||new.tenant_role||':'||new.account_type||':'||new.master_account_id,0));
 select * into prior from copy_trading_private.master_broker_broadcast where tenant_role=new.tenant_role and master_account_id=new.master_account_id and account_type=new.account_type order by revision desc limit 1;
 if new.revision::bigint<>coalesce(prior.revision,0)::bigint+1 or not coalesce(
 ((prior.revision is null or prior.state='stopped') and new.action='start') or
 (prior.state='active' and new.action in ('pause','stop')) or
 (prior.state='paused' and new.action in ('resume','stop')),false) then
 raise exception 'broadcast revision or transition conflict' using errcode='23514';end if;
 new.state=case when new.action='pause' then 'paused' when new.action='stop' then 'stopped' else 'active' end;
 new.changed_at=clock_timestamp();return new;
end; $$;
revoke all on function copy_trading_private.apply_master_broker_broadcast() from public;
grant execute on function copy_trading_private.apply_master_broker_broadcast() to copy_trading_store;
create trigger apply_master_broker_broadcast before insert on copy_trading_private.master_broker_broadcast for each row execute function copy_trading_private.apply_master_broker_broadcast();

-- Balance sharing is independently opted into by the follower, never assumed
-- from a token grant or copy permission.
create table copy_trading_private.follower_balance_shares (
 tenant_role name not null default session_user,
 record_id uuid not null,
 revision integer not null check(revision between 1 and 2147483647),
 allowed boolean not null,
 changed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,record_id,revision),
 foreign key(tenant_role,record_id) references copy_trading_private.follower_credentials(tenant_role,record_id)
);
alter table copy_trading_private.follower_balance_shares enable row level security;
alter table copy_trading_private.follower_balance_shares force row level security;
revoke all on copy_trading_private.follower_balance_shares from public;
grant select on copy_trading_private.follower_balance_shares to copy_trading_store;
grant insert(record_id,revision,allowed) on copy_trading_private.follower_balance_shares to copy_trading_store;
create policy follower_balance_shares_read on copy_trading_private.follower_balance_shares for select to copy_trading_store using(tenant_role=session_user);
create policy follower_balance_shares_insert on copy_trading_private.follower_balance_shares for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name);
create function copy_trading_private.apply_follower_balance_share()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare prior_revision integer;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then raise exception 'restricted context required' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('follower-balance-share:'||new.tenant_role||':'||new.record_id,0));
 perform 1 from copy_trading_private.follower_credentials where tenant_role=new.tenant_role and record_id=new.record_id and state='pending' for share;
 if not found then raise exception 'pending follower required' using errcode='42501';end if;
 select max(revision) into prior_revision from copy_trading_private.follower_balance_shares where tenant_role=new.tenant_role and record_id=new.record_id;
 if new.revision::bigint<>coalesce(prior_revision,0)::bigint+1 then raise exception 'balance preference revision conflict' using errcode='23514';end if;
 new.changed_at=clock_timestamp();return new;
end; $$;
revoke all on function copy_trading_private.apply_follower_balance_share() from public;
grant execute on function copy_trading_private.apply_follower_balance_share() to copy_trading_store;
create trigger apply_follower_balance_share before insert on copy_trading_private.follower_balance_shares for each row execute function copy_trading_private.apply_follower_balance_share();
create index demo_copy_dashboard_activity on copy_trading_private.demo_copy_orders(tenant_role,master_account_id,reserved_at desc,order_id desc);
create index real_copy_dashboard_activity on copy_trading_private.real_copy_orders(tenant_role,master_account_id,reserved_at desc,order_id desc);
create index demo_copy_dashboard_follower on copy_trading_private.demo_copy_orders(tenant_role,master_account_id,follower_account_id,reserved_at desc);
create index real_copy_dashboard_follower on copy_trading_private.real_copy_orders(tenant_role,master_account_id,follower_account_id,reserved_at desc);
commit;
