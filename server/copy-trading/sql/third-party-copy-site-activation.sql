-- Per-site activation for provisioned copy trading. No site is enabled by this migration.
begin;
create function third_party_private.set_copy_site_activation(p_client_id uuid,p_domain text,p_enabled boolean,p_reason text)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; r record; c record; role_ok boolean;
begin
 actor:=third_party_private.require_copy_provision_admin();
 if p_client_id is null or p_enabled is null or p_domain is null or
    not coalesce(length(btrim(p_reason)) between 1 and 1000,false) then
  raise exception 'invalid activation request' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-site-onboarding:'||p_client_id::text,0));
 select * into r from copy_trading_private.site_registry where client_id=p_client_id for update;
 if not found or r.domain is distinct from p_domain then
  raise exception 'site identity changed' using errcode='55000';
 end if;
 if p_enabled then
  select domain,deriv_app_id,is_active into c from public.third_party_clients where id=p_client_id;
  select exists(select 1 from pg_roles where rolname=r.tenant_role and rolcanlogin
    and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls) into role_ok;
  if not found or not coalesce(role_ok and r.source_active and c.is_active and
    r.domain=lower(btrim(c.domain)) and r.oauth_app_id=c.deriv_app_id and
    r.oauth_app_id ~ '^[A-Za-z0-9_-]{1,128}$' and r.pat_app_id ~ '^[A-Za-z0-9_-]{1,128}$',false) then
   raise exception 'site must be active and provisioned' using errcode='55000';
  end if;
 end if;
 update copy_trading_private.site_registry set enabled=p_enabled where client_id=p_client_id;
 insert into public.third_party_admin_audit_events(admin_user_id,client_id,action,target_type,target_id,previous_values,new_values,reason)
 values(actor,p_client_id,'set_copy_trading_site_activation','copy_trading_site',p_client_id,
  jsonb_build_object('enabled',r.enabled),jsonb_build_object('enabled',p_enabled,'domain',r.domain),btrim(p_reason));
 return jsonb_build_object('clientId',p_client_id,'enabled',p_enabled);
end; $$;
create function public.third_party_set_copy_site_activation(p_client_id uuid,p_domain text,p_enabled boolean,p_reason text)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select third_party_private.set_copy_site_activation(p_client_id,p_domain,p_enabled,p_reason);
$$;
revoke all on function third_party_private.set_copy_site_activation(uuid,text,boolean,text),
 public.third_party_set_copy_site_activation(uuid,text,boolean,text) from public,anon,authenticated,service_role,copy_trading_store;
grant execute on function third_party_private.set_copy_site_activation(uuid,text,boolean,text),
 public.third_party_set_copy_site_activation(uuid,text,boolean,text) to authenticated;
commit;