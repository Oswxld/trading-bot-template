-- Reviewable migration; apply only after explicit operator review.
-- Demo broker opt-in is independent of enrollment/token storage and real controls.
begin;
create table copy_trading_private.demo_copy_controls (
 tenant_role name not null default session_user,
 record_id uuid not null,
 revision integer not null check(revision between 1 and 2147483647),
 action text not null check(action in ('start','pause','resume','stop')),
 state text not null check(state in ('active','paused','stopped')),
 settings_revision integer check(settings_revision between 1 and 2147483647),
 consent_version text check(consent_version='demo-copy-consent-v1'),
 changed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,record_id,revision),
 foreign key(tenant_role,record_id) references copy_trading_private.follower_credentials(tenant_role,record_id),
 check ((action in ('start','resume') and settings_revision is not null and consent_version is not null)
 or (action in ('pause','stop') and settings_revision is null and consent_version is null))
);
alter table copy_trading_private.demo_copy_controls enable row level security;
alter table copy_trading_private.demo_copy_controls force row level security;
revoke all on copy_trading_private.demo_copy_controls from public;
grant select on copy_trading_private.demo_copy_controls to copy_trading_store;
grant insert(record_id,revision,action,settings_revision,consent_version) on copy_trading_private.demo_copy_controls to copy_trading_store;
create policy own_real_control_read on copy_trading_private.demo_copy_controls for select to copy_trading_store
 using(tenant_role=session_user);
create policy own_real_control_insert on copy_trading_private.demo_copy_controls for insert to copy_trading_store
 with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name);
create function copy_trading_private.apply_demo_copy_control()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 follower copy_trading_private.follower_credentials%rowtype;
 prior copy_trading_private.demo_copy_controls%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted demo control context required' using errcode='42501';
 end if;
 select * into follower from copy_trading_private.follower_credentials
 where tenant_role=new.tenant_role and record_id=new.record_id and account_type='demo';
 if not found then raise exception 'demo follower required' using errcode='42501'; end if;
 -- Any future reservation must use this same account-level lock.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('demo-copy-v1:'||new.tenant_role::text||':'||follower.account_id,0));
 select * into prior from copy_trading_private.demo_copy_controls
 where tenant_role=new.tenant_role and record_id=new.record_id order by revision desc limit 1;
 if new.revision::bigint<>coalesce(prior.revision,0)::bigint+1 then
  raise exception 'demo control revision conflict' using errcode='23514';
 end if;
 if not coalesce(((prior.revision is null and new.action in ('start','stop'))
  or (prior.state='stopped' and new.action='start')
  or (prior.state='active' and new.action in ('pause','stop'))
  or (prior.state='paused' and new.action in ('resume','stop'))),false) then
  raise exception 'invalid demo control transition' using errcode='23514';
 end if;
 if new.action in ('start','resume') then
  perform 1 from copy_trading_private.follower_credentials c
   join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
   where c.tenant_role=new.tenant_role and c.record_id=new.record_id and c.account_type='demo'
   and c.state='pending' and not c.execution_enabled and c.credential_envelope is not null
   and s.revision=new.settings_revision
   for share of c,s;
  if not found or new.consent_version is distinct from 'demo-copy-consent-v1' then
   raise exception 'current demo consent and settings required' using errcode='42501';
  end if;
 end if;
 new.state=case new.action when 'pause' then 'paused' when 'stop' then 'stopped' else 'active' end;
 new.changed_at=clock_timestamp();
 return new;
end;
$$;
revoke all on function copy_trading_private.apply_demo_copy_control() from public;
grant execute on function copy_trading_private.apply_demo_copy_control() to copy_trading_store;
create trigger apply_demo_copy_control before insert on copy_trading_private.demo_copy_controls
 for each row execute function copy_trading_private.apply_demo_copy_control();
commit;
