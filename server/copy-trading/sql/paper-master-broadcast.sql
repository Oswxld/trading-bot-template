-- Simulated master broadcast controls. Apply after paper-session-controls.sql.
begin;
create table copy_trading_private.paper_master_broadcast (
 tenant_role name not null default session_user,
 master_account_id text not null check(master_account_id ~ '^[A-Za-z0-9_-]{1,128}$' and master_account_id !~* '_ADMIN_TEST$'),
 revision integer not null check(revision between 1 and 2147483647),
 action text not null check(action in ('start','pause','resume','stop')),
 state text not null check(state in ('active','paused','stopped')),
 changed_at timestamptz not null default clock_timestamp(),
 account_type text not null default 'demo' check(account_type='demo'),
 simulated boolean not null default true check(simulated),
 execution_authorized boolean not null default false check(not execution_authorized),
 primary key(tenant_role,master_account_id,revision)
);
alter table copy_trading_private.paper_master_broadcast enable row level security;
alter table copy_trading_private.paper_master_broadcast force row level security;
revoke all on copy_trading_private.paper_master_broadcast from public;
grant select on copy_trading_private.paper_master_broadcast to copy_trading_store;
grant insert(master_account_id,revision,action) on copy_trading_private.paper_master_broadcast to copy_trading_store;
create policy own_broadcast_read on copy_trading_private.paper_master_broadcast for select to copy_trading_store using(tenant_role=session_user);
create policy own_broadcast_insert on copy_trading_private.paper_master_broadcast for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name and simulated and not execution_authorized);
create function copy_trading_private.apply_paper_master_broadcast()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 prior copy_trading_private.paper_master_broadcast%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper broadcast context required' using errcode='42501';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paper-master-v1:'||new.tenant_role::text||':'||new.master_account_id,0));
 select * into prior from copy_trading_private.paper_master_broadcast
 where tenant_role=new.tenant_role and master_account_id=new.master_account_id order by revision desc limit 1;
 if new.revision::bigint<>coalesce(prior.revision,0)::bigint+1 then
  raise exception 'paper broadcast revision conflict' using errcode='23514';
 end if;
 if not coalesce((prior.revision is null and new.action in ('start','stop'))
 or (prior.state='active' and new.action in ('pause','stop'))
 or (prior.state='paused' and new.action in ('resume','stop'))
 or (prior.state='stopped' and new.action='start'),false) then
  raise exception 'invalid paper broadcast transition' using errcode='23514';
 end if;
 new.state=case new.action when 'pause' then 'paused' when 'stop' then 'stopped' else 'active' end;
 new.changed_at=clock_timestamp();
 return new;
end;
$$;
revoke all on function copy_trading_private.apply_paper_master_broadcast() from public;
grant execute on function copy_trading_private.apply_paper_master_broadcast() to copy_trading_store;
create trigger apply_paper_master_broadcast before insert on copy_trading_private.paper_master_broadcast
 for each row execute function copy_trading_private.apply_paper_master_broadcast();

create function copy_trading_private.guard_paper_master_broadcast()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 intent copy_trading_private.paper_copy_intents%rowtype;
 control copy_trading_private.paper_master_broadcast%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper reservation context required' using errcode='42501';
 end if;
 select i.* into intent from copy_trading_private.paper_copy_intents i
 where i.tenant_role=new.tenant_role and i.intent_id=new.intent_id;
 if not found then raise exception 'paper intent unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('paper-master-v1:'||new.tenant_role::text||':'||intent.master_account_id,0));
 select * into control from copy_trading_private.paper_master_broadcast
 where tenant_role=new.tenant_role and master_account_id=intent.master_account_id order by revision desc limit 1;
 if not found or control.state<>'active' or intent.created_at<control.changed_at or intent.purchase_at<control.changed_at then
  raise exception 'paper broadcast inactive or intent predates activation' using errcode='42501';
 end if;
 return new;
end;
$$;
revoke all on function copy_trading_private.guard_paper_master_broadcast() from public;
grant execute on function copy_trading_private.guard_paper_master_broadcast() to copy_trading_store;
-- Alphabetical trigger order: follower activation, master gate, stake guard.
create trigger guard_paper_master_broadcast before insert on copy_trading_private.paper_reservations
 for each row execute function copy_trading_private.guard_paper_master_broadcast();
commit;
