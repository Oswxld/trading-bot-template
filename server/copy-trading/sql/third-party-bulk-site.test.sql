-- Dedicated disposable database only, after the broker-only base migration.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create table public.third_party_clients(id uuid primary key,domain text not null,deriv_app_id text);
insert into public.third_party_clients values
 ('11111111-1111-4111-8111-111111111111','site-a.example','app-a'),
 ('22222222-2222-4222-8222-222222222222','site-b.example','app-b');
\ir third-party-bulk-site.sql
create role ct_11111111111141118111111111111111 login in role copy_trading_store;
create role ct_22222222222242228222222222222222 login in role copy_trading_store;
set session authorization ct_11111111111141118111111111111111;
do $$ begin
 if (select count(*) from copy_trading_private.site_registry)<>1 or (select enabled from copy_trading_private.site_registry) then raise exception 'site registry leaked or enabled';end if;
 begin
 insert into copy_trading_private.master_profiles(account_id,account_type,currency,display_name) values('DOT100','demo','USD','A');
 raise exception 'disabled site accepted master';
 exception when insufficient_privilege then null; end;
end $$;
reset session authorization;
update copy_trading_private.site_registry set enabled=true,pat_app_id='pat-a' where domain='site-a.example';
update copy_trading_private.site_registry set enabled=true,pat_app_id='pat-b' where domain='site-b.example';
set session authorization ct_11111111111141118111111111111111;
insert into copy_trading_private.master_profiles(account_id,account_type,currency,display_name) values('DOT100','demo','USD','Site A'),('CR100','real','USD','Site A real');
update copy_trading_private.master_profiles set accepting_followers=true where account_id='DOT100';
insert into copy_trading_private.follower_credentials(record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values('33333333-3333-4333-8333-333333333333','DOT200','demo','USD','DOT100','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
do $$ begin
 begin
 insert into copy_trading_private.master_profiles(account_id,account_type,currency,display_name) values('DOT200','demo','USD','Conflicting role');
 raise exception 'follower became master';
 exception when check_violation then null;end;
 begin
 update copy_trading_private.site_registry set enabled=false;
 raise exception 'tenant can administer registry';
 exception when insufficient_privilege then null;end;
 begin
 update copy_trading_private.master_profiles set is_default=true;
 raise exception 'tenant can choose its own default';
 exception when insufficient_privilege then null;end;
end $$;
reset session authorization;
set session authorization ct_22222222222242228222222222222222;
do $$ begin
 if exists(select 1 from copy_trading_private.master_profiles) or exists(select 1 from copy_trading_private.follower_credentials) then raise exception 'site A data leaked';end if;
 begin
 insert into copy_trading_private.follower_credentials(record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values('33333333-3333-4333-8333-333333333333','DOT201','demo','USD','DOT100','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
 raise exception 'cross-site master accepted'; exception when check_violation then null;end;
end $$;
insert into copy_trading_private.master_profiles(account_id,account_type,currency,display_name) values('DOT100','demo','USD','Site B');
reset session authorization;
update copy_trading_private.site_registry set enabled=false where domain='site-a.example';
set session authorization ct_11111111111141118111111111111111;
do $$ begin
 if exists(select 1 from copy_trading_private.master_profiles) or exists(select 1 from copy_trading_private.follower_credentials) then raise exception 'disabled site still sees data';end if;
end $$;
reset session authorization;
set session authorization authenticated;
do $$ begin
 begin perform 1 from copy_trading_private.follower_credentials;raise exception 'public auth role has access';exception when insufficient_privilege then null;end;
end $$;
reset session authorization;
