-- Register each future white-label website automatically. Reporting App IDs
-- are candidates only; reporting PATs are never read or copied.
begin;
alter table copy_trading_private.site_registry
 add column reporting_app_id_candidate text check(reporting_app_id_candidate ~ '^[A-Za-z0-9_-]{1,128}$'),
 add column source_active boolean not null default false;

create function copy_trading_private.refresh_onboarding_site(p_client_id uuid)
 returns void language plpgsql security invoker set search_path=pg_catalog as $$
declare
 s record;
 normalized_domain text;
 valid_domain boolean;
 valid_oauth boolean;
 available boolean;
 candidate text;
begin
 -- Source writes and reconciliation for a single client serialize here.
 perform pg_advisory_xact_lock(hashtextextended('copy-site-onboarding:'||p_client_id::text,0));
 select c.id,c.domain,c.deriv_app_id,c.is_active,
        m.trading_app_id,m.reporting_app_id,m.enabled as markup_enabled
 into s
 from public.third_party_clients c
 left join third_party_private.deriv_markup_connections m on m.client_id=c.id
 where c.id=p_client_id;
 if not found then return; end if;
 normalized_domain:=lower(btrim(s.domain));
 valid_domain:=coalesce(normalized_domain ~ '^[a-z0-9][a-z0-9.-]*[a-z0-9]$' and length(normalized_domain)<=253,false);
 valid_oauth:=coalesce(s.deriv_app_id ~ '^[A-Za-z0-9_-]{1,128}$',false);
 available:=coalesce(s.is_active,false) and valid_domain and valid_oauth;
 if valid_oauth and s.markup_enabled and s.trading_app_id=s.deriv_app_id
    and s.reporting_app_id ~ '^[A-Za-z0-9_-]{1,128}$' then
   candidate:=s.reporting_app_id;
 end if;
 if not valid_domain then
   -- Do not break existing website onboarding for unsupported domains.
   -- An existing registry entry becomes unavailable until repaired.
   update copy_trading_private.site_registry r
   set enabled=false,source_active=false,reporting_app_id_candidate=null,
       pat_app_id=case when r.pat_app_id=r.reporting_app_id_candidate then null else r.pat_app_id end
   where r.client_id=p_client_id;
   return;
 end if;
 insert into copy_trading_private.site_registry as r
 (client_id,tenant_role,domain,oauth_app_id,source_active,reporting_app_id_candidate)
 values(p_client_id,('ct_'||replace(p_client_id::text,'-',''))::name,normalized_domain,
        case when valid_oauth then s.deriv_app_id else null end,available,candidate)
 on conflict(client_id) do update set
   domain=excluded.domain,
   oauth_app_id=excluded.oauth_app_id,
   source_active=excluded.source_active,
   reporting_app_id_candidate=excluded.reporting_app_id_candidate,
   enabled=r.enabled and excluded.source_active
    and r.domain=excluded.domain and r.oauth_app_id is not distinct from excluded.oauth_app_id
    and r.reporting_app_id_candidate is not distinct from excluded.reporting_app_id_candidate,
   pat_app_id=case when r.pat_app_id=r.reporting_app_id_candidate
    and r.reporting_app_id_candidate is distinct from excluded.reporting_app_id_candidate
    then null else r.pat_app_id end
 where (r.domain,r.oauth_app_id,r.source_active,r.reporting_app_id_candidate)
       is distinct from (excluded.domain,excluded.oauth_app_id,excluded.source_active,excluded.reporting_app_id_candidate)
    or (r.enabled and not excluded.source_active);
end; $$;
revoke all on function copy_trading_private.refresh_onboarding_site(uuid) from public,anon,authenticated,service_role,copy_trading_store;

-- The onboarding roles retain only their existing source-table permissions.
-- This private definer has no caller-controlled query or credentials.
create function copy_trading_private.sync_onboarding_site()
 returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_table_schema='public' and tg_table_name='third_party_clients' then
   perform copy_trading_private.refresh_onboarding_site(new.id);
 elsif tg_table_schema='third_party_private' and tg_table_name='deriv_markup_connections' then
   if tg_op='DELETE' then
     perform copy_trading_private.refresh_onboarding_site(old.client_id);
   else
     if tg_op='UPDATE' and old.client_id is distinct from new.client_id then
       perform copy_trading_private.refresh_onboarding_site(old.client_id);
     end if;
     perform copy_trading_private.refresh_onboarding_site(new.client_id);
   end if;
 else
   raise exception 'unexpected onboarding source' using errcode='42501';
 end if;
 return null;
end; $$;
revoke all on function copy_trading_private.sync_onboarding_site() from public,anon,authenticated,service_role,copy_trading_store;

create trigger copy_trading_onboard_client
 after insert or update of domain,deriv_app_id,is_active on public.third_party_clients
 for each row execute function copy_trading_private.sync_onboarding_site();
create trigger copy_trading_onboard_markup
 after insert or update of client_id,trading_app_id,reporting_app_id,enabled or delete on third_party_private.deriv_markup_connections
 for each row execute function copy_trading_private.sync_onboarding_site();

-- Backfill existing clients through exactly the same path. No app is approved
-- by this migration, and no site is automatically enabled.
do $$ declare c record; begin
 for c in select id from public.third_party_clients order by id loop
   perform copy_trading_private.refresh_onboarding_site(c.id);
 end loop;
end $$;
alter table copy_trading_private.site_registry
 add constraint enabled_requires_active_onboarding check(not enabled or source_active);
commit;
