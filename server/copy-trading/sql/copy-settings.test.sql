-- Disposable database only. Run after credential-store.test.sql.
-- Tenant A's original record is revoked, tenant B's same record ID is pending.
begin;
set session authorization ct_fixture_b;
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('11111111-2222-4333-8444-555555555555','fixed',50,200,3,1000,500);
do $$
begin
 if (select count(*) from copy_trading_private.follower_settings where revision=1)<>1 then raise exception 'initial settings missing'; end if;
 begin
 update copy_trading_private.follower_settings set max_stake_minor=250;
 raise exception 'update without revision increment accepted';
 exception when check_violation then null;
 end;
 begin
 update copy_trading_private.follower_settings set revision=2,fixed_stake_minor=201;
 raise exception 'stake over cap accepted';
 exception when check_violation then null;
 end;
 begin
 update copy_trading_private.follower_settings set revision=2,max_concurrent=101;
 raise exception 'concurrency over cap accepted';
 exception when check_violation then null;
 end;
 begin
 update copy_trading_private.follower_settings set revision=2,sizing_mode='exact';
 raise exception 'inactive fixed stake accepted';
 exception when check_violation then null;
 end;
 update copy_trading_private.follower_settings set revision=2,sizing_mode='multiplier',fixed_stake_minor=null,multiplier_minor=125 where revision=1;
 if not found then raise exception 'valid revision update failed'; end if;
 update copy_trading_private.follower_settings set revision=2,max_stake_minor=150 where revision=1;
 if found then raise exception 'stale revision write accepted'; end if;
 begin
 delete from copy_trading_private.follower_settings;
 raise exception 'settings delete allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
set session authorization ct_fixture_a;
do $$
begin
 if (select count(*) from copy_trading_private.follower_settings)<>0 then raise exception 'tenant B settings leaked'; end if;
 update copy_trading_private.follower_settings set revision=3,max_stake_minor=100;
 if found then raise exception 'cross-tenant update'; end if;
 begin
 insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('11111111-2222-4333-8444-555555555555','exact',100,1,500,500);
 raise exception 'settings for revoked parent accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('77777777-1111-4222-8333-444444444444','DOT789','demo','USD','DOT456','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
do $$
begin
 if exists(select 1 from copy_trading_private.follower_settings) then raise exception 'replacement inherited settings'; end if;
end $$;
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('77777777-1111-4222-8333-444444444444','exact',100,1,500,500);
update copy_trading_private.follower_credentials
 set state='revoked',credential_envelope=null,revoked_at=statement_timestamp()
 where record_id='77777777-1111-4222-8333-444444444444';
do $$
begin
 if exists(select 1 from copy_trading_private.follower_settings) then raise exception 'revoked settings visible'; end if;
 update copy_trading_private.follower_settings set revision=2,max_stake_minor=200;
 if found then raise exception 'revoked settings editable'; end if;
end $$;
reset session authorization;
set session authorization ct_fixture_guest;
do $$
begin
 begin
 perform count(*) from copy_trading_private.follower_settings;
 raise exception 'guest settings access';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
rollback;
