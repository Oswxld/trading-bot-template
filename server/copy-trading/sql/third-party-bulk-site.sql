-- Applied after the existing broker-only copy tables. Dwellio's existing
-- third-party clients are the source of website identity; not their branding.
-- All sites are initially disabled. No site login or credential is provisioned.
begin;
create table copy_trading_private.site_registry (
 client_id uuid primary key references public.third_party_clients(id) on delete restrict,
 tenant_role name not null unique check (tenant_role::text='ct_'||replace(client_id::text,'-','')),
 domain text not null check (domain ~ '^[a-z0-9][a-z0-9.-]*[a-z0-9]$' and length(domain)<=253),
 oauth_app_id text check (oauth_app_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 pat_app_id text check (pat_app_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 enabled boolean not null default false,
 created_at timestamptz not null default statement_timestamp(),
 check (not enabled or (oauth_app_id is not null and pat_app_id is not null))
);
alter table copy_trading_private.site_registry enable row level security;
alter table copy_trading_private.site_registry force row level security;
revoke all on copy_trading_private.site_registry from public, anon, authenticated, service_role;
grant select on copy_trading_private.site_registry to copy_trading_store;
create policy bulk_site_read on copy_trading_private.site_registry
 for select to copy_trading_store using (tenant_role=session_user);
insert into copy_trading_private.site_registry(client_id,tenant_role,domain,oauth_app_id)
 select id,('ct_'||replace(id::text,'-',''))::name,lower(domain),deriv_app_id
 from public.third_party_clients;

create table copy_trading_private.master_profiles (
 tenant_role name not null default session_user references copy_trading_private.site_registry(tenant_role) on delete restrict,
 master_id uuid not null default gen_random_uuid(),
 account_id text not null check(account_id ~ '^[A-Za-z0-9_-]{1,128}$' and account_id !~* '_ADMIN_TEST$'),
 account_type text not null check(account_type in ('real','demo')),
 currency text not null check(currency ~ '^[A-Z0-9]{2,12}$'),
 display_name text not null check(length(btrim(display_name)) between 1 and 80),
 active boolean not null default true,
 accepting_followers boolean not null default false,
 is_default boolean not null default false,
 created_at timestamptz not null default statement_timestamp(),
 primary key(tenant_role,master_id),
 unique(tenant_role,account_type,account_id),
 check(active or not accepting_followers)
);
create unique index one_master_account_case_insensitive on copy_trading_private.master_profiles(tenant_role,account_type,lower(account_id));
create unique index one_site_default_master_per_mode on copy_trading_private.master_profiles(tenant_role,account_type) where is_default;
alter table copy_trading_private.master_profiles enable row level security;
alter table copy_trading_private.master_profiles force row level security;
revoke all on copy_trading_private.master_profiles from public, anon, authenticated, service_role;
grant select on copy_trading_private.master_profiles to copy_trading_store;
grant insert(account_id,account_type,currency,display_name) on copy_trading_private.master_profiles to copy_trading_store;
grant update(display_name,active,accepting_followers) on copy_trading_private.master_profiles to copy_trading_store;
create policy master_profiles_read on copy_trading_private.master_profiles for select to copy_trading_store using(tenant_role=session_user);
create policy master_profiles_insert on copy_trading_private.master_profiles for insert to copy_trading_store with check(tenant_role=session_user and active and not accepting_followers and not is_default);
create policy master_profiles_update on copy_trading_private.master_profiles for update to copy_trading_store using(tenant_role=session_user) with check(tenant_role=session_user);

alter table copy_trading_private.follower_credentials
 add foreign key(tenant_role,account_type,master_account_id) references copy_trading_private.master_profiles(tenant_role,account_type,account_id) on delete restrict;
create unique index one_pending_follower_case_insensitive on copy_trading_private.follower_credentials(tenant_role,account_type,lower(account_id)) where state='pending';

-- One role per account/mode in a site. Serialize role changes to prevent
-- a master registration and follower enrollment racing each other.
create function copy_trading_private.guard_site_master_role()
 returns trigger language plpgsql security invoker set search_path=pg_catalog,copy_trading_private as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'read committed required' using errcode='42501'; end if;
 if new.active then
  perform pg_advisory_xact_lock(hashtextextended('copy-role:'||new.tenant_role||':'||new.account_type||':'||lower(new.account_id),0));
  if exists(select 1 from copy_trading_private.follower_credentials c where c.tenant_role=new.tenant_role
      and c.account_type=new.account_type and lower(c.account_id)=lower(new.account_id) and c.state='pending') then
   raise exception 'account must stop following before registering as master' using errcode='23514';
  end if;
 end if;
 return new;
end; $$;
revoke all on function copy_trading_private.guard_site_master_role() from public, anon, authenticated, service_role;
grant execute on function copy_trading_private.guard_site_master_role() to copy_trading_store;
create trigger guard_site_master_role before insert or update on copy_trading_private.master_profiles
 for each row execute function copy_trading_private.guard_site_master_role();

create function copy_trading_private.guard_site_follower_role()
 returns trigger language plpgsql security invoker set search_path=pg_catalog,copy_trading_private as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'read committed required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-role:'||new.tenant_role||':'||new.account_type||':'||lower(new.account_id),0));
 if exists(select 1 from copy_trading_private.master_profiles m where m.tenant_role=new.tenant_role
      and m.account_type=new.account_type and lower(m.account_id)=lower(new.account_id) and m.active) then
  raise exception 'account must deactivate master role before following' using errcode='23514';
 end if;
 perform 1 from copy_trading_private.master_profiles m where m.tenant_role=new.tenant_role
      and m.account_type=new.account_type and m.account_id=new.master_account_id and m.active and m.accepting_followers for share;
 if not found then raise exception 'master is not accepting followers' using errcode='23514'; end if;
 return new;
end; $$;
revoke all on function copy_trading_private.guard_site_follower_role() from public, anon, authenticated, service_role;
grant execute on function copy_trading_private.guard_site_follower_role() to copy_trading_store;
create trigger guard_site_follower_role before insert on copy_trading_private.follower_credentials
 for each row execute function copy_trading_private.guard_site_follower_role();

-- Every existing broker-only table is additionally restricted to a registered,
-- enabled site; original per-login RLS and append-only grants stay in place.
do $$
declare t text;
begin
 foreach t in array array['master_profiles','follower_credentials','follower_settings',
  'master_order_claims','real_master_order_claims','demo_copy_controls','demo_copy_orders','demo_copy_receipts','demo_copy_settlements',
  'real_copy_controls','real_copy_orders','real_copy_receipts','real_copy_settlements','master_broker_broadcast','follower_balance_shares']
 loop
  execute format('revoke all on copy_trading_private.%I from public, anon, authenticated, service_role',t);
  execute format('create policy registered_enabled_site on copy_trading_private.%I as restrictive for all to copy_trading_store using (exists(select 1 from copy_trading_private.site_registry s where s.tenant_role=session_user and s.enabled)) with check (exists(select 1 from copy_trading_private.site_registry s where s.tenant_role=session_user and s.enabled))',t);
 end loop;
end; $$;
revoke all on schema copy_trading_private from anon,authenticated,service_role;
commit;
