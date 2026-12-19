-- Reviewable schema; apply after credential-store.sql, never automatically
-- to an existing production database. Values are inactive configuration.
begin;
create table copy_trading_private.follower_settings (
 tenant_role name not null default session_user,
 record_id uuid not null,
 settings_version integer not null default 1 check (settings_version = 1),
 revision integer not null default 1 check (revision between 1 and 2147483647),
 sizing_mode text not null check (sizing_mode in ('fixed','exact','multiplier')),
 fixed_stake_minor integer check (fixed_stake_minor between 1 and 100000000),
 multiplier_minor integer check (multiplier_minor between 1 and 10000),
 max_stake_minor integer not null check (max_stake_minor between 1 and 100000000),
 max_concurrent integer not null check (max_concurrent between 1 and 100),
 stop_loss_minor integer not null check (stop_loss_minor between 1 and 100000000),
 take_profit_minor integer not null check (take_profit_minor between 1 and 100000000),
 created_at timestamptz not null default statement_timestamp(),
 updated_at timestamptz not null default statement_timestamp(),
 primary key (tenant_role,record_id),
 foreign key (tenant_role,record_id) references copy_trading_private.follower_credentials(tenant_role,record_id) on delete restrict,
 check (
  (sizing_mode='fixed' and fixed_stake_minor is not null and multiplier_minor is null)
  or (sizing_mode='exact' and fixed_stake_minor is null and multiplier_minor is null)
  or (sizing_mode='multiplier' and fixed_stake_minor is null and multiplier_minor is not null)
 ),
 check (fixed_stake_minor is null or fixed_stake_minor<=max_stake_minor),
 check (max_stake_minor<=stop_loss_minor),
 check (updated_at>=created_at)
);
alter table copy_trading_private.follower_settings enable row level security;
alter table copy_trading_private.follower_settings force row level security;
revoke all on copy_trading_private.follower_settings from public;
grant select on copy_trading_private.follower_settings to copy_trading_store;
grant insert (record_id,sizing_mode,fixed_stake_minor,multiplier_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 on copy_trading_private.follower_settings to copy_trading_store;
grant update (revision,sizing_mode,fixed_stake_minor,multiplier_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 on copy_trading_private.follower_settings to copy_trading_store;
-- A historical settings row is invisible after its enrollment is revoked.
create policy own_pending_settings_read on copy_trading_private.follower_settings
 for select to copy_trading_store using (
 tenant_role=session_user and exists (
  select 1 from copy_trading_private.follower_credentials c
  where c.tenant_role=follower_settings.tenant_role and c.record_id=follower_settings.record_id
    and c.state='pending' and not c.execution_enabled
 ));
create policy own_pending_settings_insert on copy_trading_private.follower_settings
 for insert to copy_trading_store with check (
 tenant_role=session_user and revision=1 and exists (
  select 1 from copy_trading_private.follower_credentials c
  where c.tenant_role=follower_settings.tenant_role and c.record_id=follower_settings.record_id
    and c.state='pending' and not c.execution_enabled
 ));
create policy own_pending_settings_update on copy_trading_private.follower_settings
 for update to copy_trading_store using (
 tenant_role=session_user and exists (
  select 1 from copy_trading_private.follower_credentials c
  where c.tenant_role=follower_settings.tenant_role and c.record_id=follower_settings.record_id
    and c.state='pending' and not c.execution_enabled
 )) with check (
 tenant_role=session_user and exists (
  select 1 from copy_trading_private.follower_credentials c
  where c.tenant_role=follower_settings.tenant_role and c.record_id=follower_settings.record_id
    and c.state='pending' and not c.execution_enabled
 ));
-- Invoker privileges only; no RLS bypass. A share lock conflicts with the
-- parent revocation UPDATE, so a write cannot commit after revocation while
-- relying on a stale pending parent. Phase 5C must use revision predicates.
create function copy_trading_private.check_pending_settings_write()
 returns trigger language plpgsql security invoker set search_path=pg_catalog,copy_trading_private as $$
begin
 if new.tenant_role<>session_user then
  raise exception 'settings tenant mismatch' using errcode='42501';
 end if;
 perform 1 from copy_trading_private.follower_credentials c
 where c.tenant_role=new.tenant_role and c.record_id=new.record_id
   and c.state='pending' and not c.execution_enabled
 for share;
 if not found then
  raise exception 'pending enrollment required' using errcode='42501';
 end if;
 if tg_op='INSERT' then
  if new.revision<>1 then raise exception 'invalid initial settings revision' using errcode='23514'; end if;
 else
  if new.tenant_role<>old.tenant_role or new.record_id<>old.record_id
    or new.settings_version<>old.settings_version or new.created_at<>old.created_at
    or new.revision::bigint<>old.revision::bigint+1 then
   raise exception 'invalid settings revision or identity' using errcode='23514';
  end if;
  new.updated_at=greatest(old.updated_at,statement_timestamp());
 end if;
 return new;
end;
$$;
revoke all on function copy_trading_private.check_pending_settings_write() from public;
grant execute on function copy_trading_private.check_pending_settings_write() to copy_trading_store;
create trigger enforce_pending_settings_write
 before insert or update on copy_trading_private.follower_settings
 for each row execute function copy_trading_private.check_pending_settings_write();
commit;
