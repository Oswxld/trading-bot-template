-- Durable simulated-only control events. Apply after paper-settlements.sql.
begin;
create table copy_trading_private.paper_session_controls (
 tenant_role name not null default session_user,
 session_id uuid not null,
 revision integer not null check(revision between 1 and 2147483647),
 action text not null check(action in ('start','pause','resume','stop')),
 state text not null check(state in ('active','paused','stopped')),
 changed_at timestamptz not null default clock_timestamp(),
 simulated boolean not null default true check(simulated),
 execution_authorized boolean not null default false check(not execution_authorized),
 primary key(tenant_role,session_id,revision),
 foreign key(tenant_role,session_id) references copy_trading_private.paper_sessions(tenant_role,session_id)
);
alter table copy_trading_private.paper_session_controls enable row level security;
alter table copy_trading_private.paper_session_controls force row level security;
revoke all on copy_trading_private.paper_session_controls from public;
grant select on copy_trading_private.paper_session_controls to copy_trading_store;
grant insert(session_id,revision,action) on copy_trading_private.paper_session_controls to copy_trading_store;
create policy paper_control_read on copy_trading_private.paper_session_controls for select to copy_trading_store using(tenant_role=session_user);
create policy paper_control_insert on copy_trading_private.paper_session_controls for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name and simulated and not execution_authorized);
create function copy_trading_private.apply_paper_control()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 sess copy_trading_private.paper_sessions%rowtype;
 prior copy_trading_private.paper_session_controls%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper control context required' using errcode='42501';
 end if;
 select * into sess from copy_trading_private.paper_sessions where tenant_role=new.tenant_role and session_id=new.session_id;
 if not found then raise exception 'paper session unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paper-session-v1:'||sess.tenant_role::text||':'||sess.session_id::text,0));
 select * into prior from copy_trading_private.paper_session_controls
 where tenant_role=sess.tenant_role and session_id=sess.session_id order by revision desc limit 1;
 if new.revision::bigint<>coalesce(prior.revision,0)::bigint+1 then
  raise exception 'paper control revision conflict' using errcode='23514';
 end if;
 if not coalesce(((prior.revision is null and new.action in ('start','stop'))
 or (prior.state='active' and new.action in ('pause','stop'))
 or (prior.state='paused' and new.action in ('resume','stop'))),false) then
  raise exception 'invalid paper control transition' using errcode='23514';
 end if;
 if new.action in ('start','resume') then
  perform 1 from copy_trading_private.follower_credentials c
  join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
  where c.tenant_role=sess.tenant_role and c.record_id=sess.record_id and c.account_type='demo'
  and c.account_id=sess.account_id and c.currency=sess.currency and c.state='pending' and not c.execution_enabled
  and s.revision=sess.settings_revision for share of c,s;
  if not found then raise exception 'current pending demo settings required' using errcode='42501'; end if;
 end if;
 new.state=case new.action when 'pause' then 'paused' when 'stop' then 'stopped' else 'active' end;
 new.changed_at=clock_timestamp();
 return new;
end;
$$;
revoke all on function copy_trading_private.apply_paper_control() from public;
grant execute on function copy_trading_private.apply_paper_control() to copy_trading_store;
create trigger apply_paper_control before insert on copy_trading_private.paper_session_controls
 for each row execute function copy_trading_private.apply_paper_control();

create function copy_trading_private.guard_paper_activation()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 control copy_trading_private.paper_session_controls%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper reservation context required' using errcode='42501';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paper-session-v1:'||new.tenant_role::text||':'||new.session_id::text,0));
 select * into control from copy_trading_private.paper_session_controls
 where tenant_role=new.tenant_role and session_id=new.session_id order by revision desc limit 1;
 if not found or control.state<>'active' then
  raise exception 'paper session inactive' using errcode='42501';
 end if;
 perform 1 from copy_trading_private.paper_copy_intents i
 where i.tenant_role=new.tenant_role and i.intent_id=new.intent_id and i.created_at>=control.changed_at
 and i.purchase_at>=control.changed_at and i.purchase_at>=clock_timestamp()-interval '30 seconds'
 and i.purchase_at<=clock_timestamp()+interval '2 seconds';
 if not found then raise exception 'paper intent predates activation or is stale' using errcode='42501'; end if;
 return new;
end;
$$;
revoke all on function copy_trading_private.guard_paper_activation() from public;
grant execute on function copy_trading_private.guard_paper_activation() to copy_trading_store;
-- Alphabetically precedes reserve_paper_stake; both hold the same lock.
create trigger guard_paper_activation before insert on copy_trading_private.paper_reservations
 for each row execute function copy_trading_private.guard_paper_activation();
commit;
