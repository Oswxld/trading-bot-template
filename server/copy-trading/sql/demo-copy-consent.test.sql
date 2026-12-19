-- Disposable PostgreSQL test; use existing restricted CI fixture roles.
begin;
set session authorization ct_fixture_a;
insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('31999999-2222-4333-8444-555555555555','DOT901','demo','USD','DOT900','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}'),
 ('32999999-2222-4333-8444-555555555555','CR901','real','USD','CR900','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('31999999-2222-4333-8444-555555555555','fixed',50,100,1,200,200),
 ('32999999-2222-4333-8444-555555555555','fixed',50,100,1,200,200);
do $$
begin
 if exists(select 1 from copy_trading_private.demo_copy_controls) then raise exception 'unexpected inherited consent'; end if;
 begin
  insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
   values ('32999999-2222-4333-8444-555555555555',1,'start',1,'demo-copy-consent-v1');
  raise exception 'real record accepted in demo consent';
 exception when insufficient_privilege then null;
 end;
 begin
  insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
   values ('31999999-2222-4333-8444-555555555555',1,'start',2,'demo-copy-consent-v1');
  raise exception 'stale settings accepted';
 exception when insufficient_privilege then null;
 end;
 insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
   values ('31999999-2222-4333-8444-555555555555',1,'start',1,'demo-copy-consent-v1');
 if not exists(select 1 from copy_trading_private.demo_copy_controls where state='active' and revision=1) then
  raise exception 'start failed'; end if;
 begin
  insert into copy_trading_private.demo_copy_controls(record_id,revision,action)
   values ('31999999-2222-4333-8444-555555555555',1,'pause');
  raise exception 'stale command accepted';
 exception when check_violation then null;
 end;
 insert into copy_trading_private.demo_copy_controls(record_id,revision,action)
   values ('31999999-2222-4333-8444-555555555555',2,'pause');
 update copy_trading_private.follower_credentials set state='revoked',credential_envelope=null,revoked_at=statement_timestamp()
  where record_id='31999999-2222-4333-8444-555555555555';
 begin
  insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
   values ('31999999-2222-4333-8444-555555555555',3,'resume',1,'demo-copy-consent-v1');
  raise exception 'revoked consent resumed';
 exception when insufficient_privilege then null;
 end;
 insert into copy_trading_private.demo_copy_controls(record_id,revision,action)
  values ('31999999-2222-4333-8444-555555555555',3,'stop');
 begin
  delete from copy_trading_private.demo_copy_controls;
  raise exception 'history delete allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$
begin
 if exists(select 1 from copy_trading_private.demo_copy_controls) then raise exception 'cross-tenant demo consent leaked'; end if;
end $$;
reset session authorization;
rollback;
