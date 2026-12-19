-- Phase 6: prepare disabled per-site credentials through the existing
-- MFA-verified Master Admin session. Never grant an admin login to a website.
begin;

-- Reuse the exact live-session verification already enforced by Dwellio.
-- The private helpers are not exposed as Data API schema endpoints.
create function third_party_private.require_copy_provision_admin()
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; sid text;
begin
 actor:=auth.uid();
 sid:=auth.jwt()->>'session_id';
 if current_setting('role',true) is distinct from 'authenticated'
   or actor is null or auth.jwt()->>'role' is distinct from 'authenticated'
   or auth.jwt()->>'aal' is distinct from 'aal2'
   or not coalesce(sid ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$',false) then
   raise exception 'copy provisioning forbidden' using errcode='42501';
 end if;
 if third_party_private.verify_admin_session(actor,sid::uuid) is distinct from true
   or not exists(select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null) then
   raise exception 'copy provisioning forbidden' using errcode='42501';
 end if;
 return actor;
end; $$;
revoke all on function third_party_private.require_copy_provision_admin() from public,anon,authenticated,service_role,copy_trading_store;

create function third_party_private.copy_site_setup_status(p_client_id uuid)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare r record; has_login boolean; valid_identity boolean;
begin
 perform third_party_private.require_copy_provision_admin();
 select s.client_id,s.tenant_role,s.domain,s.oauth_app_id,s.pat_app_id,
        s.reporting_app_id_candidate,s.source_active,s.enabled,
        c.domain as source_domain,c.deriv_app_id as source_oauth
 into r from copy_trading_private.site_registry s
 join public.third_party_clients c on c.id=s.client_id where s.client_id=p_client_id;
 if not found then return null; end if;
 select exists(select 1 from pg_roles p where p.rolname=r.tenant_role) into has_login;
 valid_identity:=coalesce(r.domain=lower(btrim(r.source_domain)) and r.oauth_app_id=r.source_oauth
   and r.oauth_app_id ~ '^[A-Za-z0-9_-]{1,128}$',false);
 return jsonb_build_object('clientId',r.client_id,'domain',r.domain,'oauthAppId',r.oauth_app_id,
   'reportingAppIdCandidate',r.reporting_app_id_candidate,'selectedPatAppId',r.pat_app_id,
   'hasLogin',has_login,'sourceActive',r.source_active,'enabled',r.enabled,
   'canPrepare',valid_identity and not r.enabled and not has_login and r.pat_app_id is null);
end; $$;

create function third_party_private.prepare_copy_site_setup(p_client_id uuid,p_expected_domain text,
 p_expected_oauth_app_id text,p_app_source text,p_pat_app_id text,p_scram text,p_reason text)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; r record; chosen text;
begin
 actor:=third_party_private.require_copy_provision_admin();
 if p_client_id is null or not coalesce(p_expected_domain ~ '^[a-z0-9][a-z0-9.-]*[a-z0-9]$' and length(p_expected_domain)<=253,false)
   or not coalesce(p_expected_oauth_app_id ~ '^[A-Za-z0-9_-]{1,128}$',false)
   or not coalesce(p_app_source in ('reporting','dedicated'),false)
   or not coalesce(p_pat_app_id ~ '^[A-Za-z0-9_-]{1,128}$',false)
   or not coalesce(p_scram ~ '^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$',false)
   or not coalesce(length(btrim(p_reason)) between 1 and 1000,false) then
   raise exception 'invalid copy provisioning inputs' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-site-onboarding:'||p_client_id::text,0));
 select s.client_id,s.tenant_role,s.domain,s.oauth_app_id,s.pat_app_id,s.reporting_app_id_candidate,s.enabled,
        c.domain as source_domain,c.deriv_app_id as source_oauth
 into r from copy_trading_private.site_registry s join public.third_party_clients c on c.id=s.client_id
 where s.client_id=p_client_id for update of s;
 if not found or r.domain is distinct from p_expected_domain or r.oauth_app_id is distinct from p_expected_oauth_app_id
   or r.domain is distinct from lower(btrim(r.source_domain)) or r.oauth_app_id is distinct from r.source_oauth
   or r.enabled or r.pat_app_id is not null
   or exists(select 1 from pg_roles p where p.rolname=r.tenant_role) then
   raise exception 'site must be unprovisioned with matching identity' using errcode='55000';
 end if;
 -- Inactive websites may be prepared during onboarding. Never enable.
 chosen:=case when p_app_source='reporting' then r.reporting_app_id_candidate else p_pat_app_id end;
 if chosen is distinct from p_pat_app_id then
   raise exception 'reporting candidate changed or missing' using errcode='55000';
 end if;
 -- Deterministic role name from the existing registry; only a SCRAM verifier
 -- is supplied by the server, not the plaintext generated password.
 execute format('create role %I login inherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls in role copy_trading_store password %L',
   r.tenant_role,p_scram);
 update copy_trading_private.site_registry set pat_app_id=chosen where client_id=p_client_id and not enabled;
 insert into public.third_party_admin_audit_events(admin_user_id,client_id,action,target_type,target_id,previous_values,new_values,reason)
 values(actor,p_client_id,'prepare_copy_trading_setup','copy_trading_site',p_client_id,
  jsonb_build_object('provisioned',false),
  jsonb_build_object('domain',r.domain,'pat_app_id',chosen,'app_source',p_app_source,'provisioned',true,'enabled',false),
  btrim(p_reason));
 return jsonb_build_object('clientId',p_client_id,'domain',r.domain,'oauthAppId',r.oauth_app_id,
  'tenantRole',r.tenant_role::text,'patAppId',chosen,'enabled',false);
end; $$;

-- Public RPC wrappers are invoker-only; the private definer functions each
-- enforce the same current, verified AAL2 master-admin session. Neither
-- anon, service_role nor tenant store roles receive execute permission.
create function public.third_party_copy_site_setup_status(p_client_id uuid)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select third_party_private.copy_site_setup_status(p_client_id);
$$;
create function public.third_party_prepare_copy_site_setup(p_client_id uuid,p_expected_domain text,
 p_expected_oauth_app_id text,p_app_source text,p_pat_app_id text,p_scram text,p_reason text)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select third_party_private.prepare_copy_site_setup(p_client_id,p_expected_domain,p_expected_oauth_app_id,
 p_app_source,p_pat_app_id,p_scram,p_reason);
$$;
revoke all on function third_party_private.copy_site_setup_status(uuid),
 third_party_private.prepare_copy_site_setup(uuid,text,text,text,text,text,text),
 public.third_party_copy_site_setup_status(uuid),
 public.third_party_prepare_copy_site_setup(uuid,text,text,text,text,text,text) from public,anon,authenticated,service_role,copy_trading_store;
grant execute on function third_party_private.copy_site_setup_status(uuid),
 third_party_private.prepare_copy_site_setup(uuid,text,text,text,text,text,text),
 public.third_party_copy_site_setup_status(uuid),
 public.third_party_prepare_copy_site_setup(uuid,text,text,text,text,text,text) to authenticated;
-- Existing verified admin RPC uses this schema; do not expose copy-trading
-- tables, private registry functions or role management permissions.
commit;
