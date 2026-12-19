-- Disposable broker-only database after the Phase 3 management integration.
alter table public.third_party_clients add column is_active boolean not null default true;
create schema third_party_private;
create table third_party_private.deriv_markup_connections(
 client_id uuid primary key references public.third_party_clients(id),
 trading_app_id text not null,
 reporting_app_id text not null unique,
 enabled boolean not null default true,
 token text not null
);
insert into third_party_private.deriv_markup_connections values
 ('11111111-1111-4111-8111-111111111111','app-a','reported-a',true,'fixture-only'),
 ('22222222-2222-4222-8222-222222222222','other-app','reported-b',true,'fixture-only');
\ir third-party-bulk-onboarding.sql

do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-a.example' and source_active and reporting_app_id_candidate='reported-a' and not enabled and pat_app_id='pat-a') then raise exception 'backfill failed or approved app overwritten'; end if;
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-b.example' and reporting_app_id_candidate is null) then raise exception 'mismatched app imported'; end if;
end $$;
-- Complete future onboarding under the existing source-writer privileges.
create role onboarding_fixture nologin;
grant usage on schema third_party_private to onboarding_fixture;
grant select,insert,update,delete on public.third_party_clients,third_party_private.deriv_markup_connections to onboarding_fixture;
set session authorization onboarding_fixture;
insert into public.third_party_clients values('33333333-3333-4333-8333-333333333333','SITE-C.EXAMPLE','app-c',true);
insert into third_party_private.deriv_markup_connections values('33333333-3333-4333-8333-333333333333','app-c','reported-c',true,'fixture-only');
insert into public.third_party_clients values('44444444-4444-4444-8444-444444444444','not a domain','app-d',true);
reset session authorization;
do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-c.example' and tenant_role='ct_33333333333343338333333333333333' and source_active and reporting_app_id_candidate='reported-c' and not enabled and pat_app_id is null) then raise exception 'future site onboarding failed'; end if;
 if exists(select 1 from copy_trading_private.site_registry where client_id='44444444-4444-4444-8444-444444444444') then raise exception 'invalid domain registered'; end if;
 if exists(select 1 from pg_roles where rolname='ct_33333333333343338333333333333333') then raise exception 'login automatically created'; end if;
end $$;
-- Simulate a separately approved configuration, not a real activation.
update copy_trading_private.site_registry set pat_app_id='reported-a',enabled=true where domain='site-a.example';
update third_party_private.deriv_markup_connections set token='fixture-rotated' where trading_app_id='app-a';
do $$ begin
 if not (select enabled from copy_trading_private.site_registry where domain='site-a.example') then raise exception 'token-only update disabled site';end if;
end $$;
update third_party_private.deriv_markup_connections set reporting_app_id='reported-a2' where trading_app_id='app-a';
do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-a.example' and not enabled and pat_app_id is null and reporting_app_id_candidate='reported-a2') then raise exception 'app replacement did not invalidate approval'; end if;
end $$;
update copy_trading_private.site_registry set pat_app_id='reported-a2',enabled=true where domain='site-a.example';
update public.third_party_clients set is_active=false where domain='site-a.example';
do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-a.example' and not enabled and not source_active) then raise exception 'inactive site remained enabled';end if;
 begin
   update copy_trading_private.site_registry set enabled=true where domain='site-a.example';
   raise exception 'inactive site can be enabled';
 exception when check_violation then null; end;
end $$;
update public.third_party_clients set is_active=true where domain='site-a.example';
do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-a.example' and not enabled and source_active) then raise exception 'reactivation automatically enabled site';end if;
end $$;
update copy_trading_private.site_registry set enabled=true where domain='site-a.example';
update public.third_party_clients set domain='invalid domain' where domain='site-a.example';
do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-a.example' and not enabled and not source_active and reporting_app_id_candidate is null and pat_app_id is null) then raise exception 'invalid domain did not disable site';end if;
end $$;
delete from third_party_private.deriv_markup_connections where trading_app_id='app-c';
do $$ begin
 if not exists(select 1 from copy_trading_private.site_registry where domain='site-c.example' and reporting_app_id_candidate is null and not enabled) then raise exception 'removed reporting config remains eligible';end if;
end $$;
set session authorization ct_22222222222242228222222222222222;
do $$ begin
 if (select count(*) from copy_trading_private.site_registry)<>1 then raise exception 'candidate metadata leaked across tenants';end if;
 begin
   perform copy_trading_private.refresh_onboarding_site('11111111-1111-4111-8111-111111111111');
   raise exception 'tenant has onboarding sync permission';
 exception when insufficient_privilege then null; end;
 begin
   update copy_trading_private.site_registry set reporting_app_id_candidate='forged';
   raise exception 'tenant can alter candidate';
 exception when insufficient_privilege then null; end;
end $$;
reset session authorization;
