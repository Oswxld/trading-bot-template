-- Disposable database only. Mock the existing Dwellio auth helper using
-- fixture sessions. Production uses the existing live stronger helper.
create schema auth;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz,admin boolean not null);
create table auth.sessions(id uuid primary key,user_id uuid not null,aal text not null,revoked boolean not null default false);
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create function third_party_private.verify_admin_session(p_user_id uuid,p_session_id uuid)
 returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(auth.uid()=p_user_id and auth.jwt()->>'aal'='aal2' and auth.jwt()->>'session_id'=p_session_id::text
 and exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.id=p_session_id and s.user_id=p_user_id and s.aal='aal2' and not s.revoked and u.admin),false);
$$;
grant usage on schema third_party_private to authenticated;
create table public.third_party_admin_audit_events(
 admin_user_id uuid,client_id uuid,action text,target_type text,target_id uuid,
 previous_values jsonb,new_values jsonb,reason text
);
insert into auth.users values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now(),true),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now(),false);
insert into auth.sessions values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aal2',false),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aal2',false);
insert into public.third_party_clients values
 ('55555555-5555-4555-8555-555555555555','site-e.example','oauth-e',false),
 ('66666666-6666-4666-8666-666666666666','site-f.example','oauth-f',true);
insert into third_party_private.deriv_markup_connections values
 ('66666666-6666-4666-8666-666666666666','oauth-f','report-f',true,'fixture-reporting-token');
\ir third-party-bulk-admin-provisioning.sql

-- Default public grants are explicitly removed.
do $$begin
 if has_function_privilege('anon','public.third_party_copy_site_setup_status(uuid)','execute')
 or has_function_privilege('service_role','public.third_party_prepare_copy_site_setup(uuid,text,text,text,text,text,text)','execute')
 or has_function_privilege('copy_trading_store','third_party_private.prepare_copy_site_setup(uuid,text,text,text,text,text,text)','execute')
 or has_schema_privilege('authenticated','copy_trading_private','usage') then raise exception 'unsafe copy setup grants';end if;
end$$;

set role authenticated;
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","session_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1","role":"authenticated","aal":"aal2"}',false);
do $$begin
 begin perform public.third_party_copy_site_setup_status('55555555-5555-4555-8555-555555555555');raise exception 'non-admin accessed status';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","role":"authenticated","aal":"aal1"}',false);
do $$begin
 begin perform public.third_party_copy_site_setup_status('55555555-5555-4555-8555-555555555555');raise exception 'AAL1 allowed';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","role":"authenticated","aal":"aal2"}',false);
do $$declare st jsonb; result jsonb; v text:='SCRAM-SHA-256$4096:'||repeat('A',22)||'==$'||repeat('A',43)||'=:'||repeat('A',43)||'=';
begin
 st:=public.third_party_copy_site_setup_status('55555555-5555-4555-8555-555555555555');
 if (st->>'canPrepare')::boolean is distinct from true or (st->>'sourceActive')::boolean is distinct from false then raise exception 'inactive valid new site is not prepareable';end if;
 begin perform public.third_party_prepare_copy_site_setup('55555555-5555-4555-8555-555555555555','wrong.example','oauth-e','dedicated','pat-e',v,'fixture');raise exception 'mismatched tenant accepted';exception when object_not_in_prerequisite_state then null;end;
 begin perform public.third_party_prepare_copy_site_setup('55555555-5555-4555-8555-555555555555','site-e.example','oauth-e','dedicated','pat-e','plain password','fixture');raise exception 'plaintext accepted';exception when invalid_parameter_value then null;end;
 begin perform public.third_party_prepare_copy_site_setup('55555555-5555-4555-8555-555555555555','site-e.example','oauth-e','reporting','pat-e',v,'fixture');raise exception 'missing candidate accepted';exception when object_not_in_prerequisite_state then null;end;
 result:=public.third_party_prepare_copy_site_setup('55555555-5555-4555-8555-555555555555','site-e.example','oauth-e','dedicated','pat-e',v,'fixture');
 if result->>'patAppId'<>'pat-e' or (result->>'enabled')::boolean is distinct from false then raise exception 'wrong provision result';end if;
 begin perform public.third_party_prepare_copy_site_setup('55555555-5555-4555-8555-555555555555','site-e.example','oauth-e','dedicated','other-pat',v,'fixture');raise exception 'existing login replaced';exception when object_not_in_prerequisite_state then null;end;
 st:=public.third_party_copy_site_setup_status('66666666-6666-4666-8666-666666666666');
 if st->>'reportingAppIdCandidate'<>'report-f' or st::text like '%fixture-reporting-token%' then raise exception 'reporting PAT leaked or candidate missing';end if;
 begin perform public.third_party_prepare_copy_site_setup('66666666-6666-4666-8666-666666666666','site-f.example','oauth-f','reporting','old-report',v,'fixture');raise exception 'changed candidate accepted';exception when object_not_in_prerequisite_state then null;end;
 result:=public.third_party_prepare_copy_site_setup('66666666-6666-4666-8666-666666666666','site-f.example','oauth-f','reporting','report-f',v,'fixture');
 if result->>'patAppId'<>'report-f' then raise exception 'reporting candidate not selected';end if;
end$$;
reset role;
do $$begin
 if (select count(*) from public.third_party_admin_audit_events where action='prepare_copy_trading_setup')<>2 then raise exception 'missing audit events';end if;
 if exists(select 1 from public.third_party_admin_audit_events where new_values::text like '%SCRAM%' or new_values::text like '%fixture-reporting-token%') then raise exception 'credential material in audit';end if;
 if exists(select 1 from copy_trading_private.site_registry where domain in ('site-e.example','site-f.example') and enabled) then raise exception 'site was enabled';end if;
 if not exists(select 1 from pg_roles where rolname='ct_55555555555545558555555555555555' and rolcanlogin and not rolsuper and not rolcreaterole and not rolbypassrls and not rolcreatedb and not rolreplication) then raise exception 'restricted role missing';end if;
end$$;
update auth.sessions set revoked=true where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
set role authenticated;
do $$begin
 begin perform public.third_party_copy_site_setup_status('55555555-5555-4555-8555-555555555555');raise exception 'revoked session allowed';exception when insufficient_privilege then null;end;
end$$;
reset role;
