-- Run only against a disposable local PostgreSQL database as its administrator.
create role ct_fixture_a login in role copy_trading_store;
create role ct_fixture_b login in role copy_trading_store;
create role ct_fixture_guest nologin;
set session authorization ct_fixture_a;
insert into copy_trading_private.follower_credentials
(record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
values ('11111111-2222-4333-8444-555555555555','DOT789','demo','USD','DOT456','copy-trading-consent-v1',
'{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
do $$
begin
 if (select count(*) from copy_trading_private.follower_credentials) <> 1 then raise exception 'tenant A insert not visible'; end if;
 -- Verify rejection of invalid and oversized ciphertext without relying
 -- on PostgreSQL regex repetition counts greater than 255.
 begin
 insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('33333333-4444-4555-8666-777777777777','DOT888','demo','USD','DOT456','copy-trading-consent-v1',
 jsonb_build_object('version',1,'keyId',repeat('a',32),'iv',repeat('a',16),'ciphertext',repeat('a',10924),'tag',repeat('a',22)));
 raise exception 'oversized ciphertext accepted';
 exception when check_violation then null;
 end;
 begin
 insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('33333333-4444-4555-8666-777777777777','DOT888','demo','USD','DOT456','copy-trading-consent-v1',
 jsonb_build_object('version',1,'keyId',repeat('a',32),'iv',repeat('a',16),'ciphertext','abc!','tag',repeat('a',22)));
 raise exception 'invalid ciphertext accepted';
 exception when check_violation then null;
 end;
 begin
 update copy_trading_private.follower_credentials set execution_enabled=true;
 raise exception 'unexpected update access';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$
begin
 if (select count(*) from copy_trading_private.follower_credentials) <> 0 then raise exception 'tenant A leaked'; end if;
 update copy_trading_private.follower_credentials set credential_envelope=null,state='revoked',revoked_at=statement_timestamp() where record_id='11111111-2222-4333-8444-555555555555';
 if found then raise exception 'cross tenant revocation'; end if;
 begin
 insert into copy_trading_private.follower_credentials
 (tenant_role,record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('ct_fixture_a','22222222-2222-4333-8444-555555555555','DOT999','demo','USD','DOT456','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
 raise exception 'unexpected cross tenant write';
 exception when insufficient_privilege then null;
 end;
end $$;
insert into copy_trading_private.follower_credentials
(record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
values ('11111111-2222-4333-8444-555555555555','DOT789','demo','USD','DOT456','copy-trading-consent-v1',
'{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
do $$
begin
 if (select count(*) from copy_trading_private.follower_credentials) <> 1 then raise exception 'tenant B isolation failed'; end if;
end $$;
reset session authorization;
set session authorization ct_fixture_guest;
do $$
begin
 begin
 perform count(*) from copy_trading_private.follower_credentials;
 raise exception 'unexpected guest access';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;

set session authorization ct_fixture_a;
do $$
begin
 update copy_trading_private.follower_credentials set credential_envelope=null,state='revoked',revoked_at=statement_timestamp()
 where record_id='11111111-2222-4333-8444-555555555555' and state='pending';
 if not found then raise exception 'revocation failed'; end if;
 if not exists(select 1 from copy_trading_private.follower_credentials where state='revoked' and credential_envelope is null and revoked_at is not null) then raise exception 'credential not removed'; end if;
 update copy_trading_private.follower_credentials set state='pending' where state='revoked';
 if found then raise exception 'revoked credential reactivated'; end if;
 begin
 delete from copy_trading_private.follower_credentials;
 raise exception 'unexpected delete access';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
