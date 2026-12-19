-- Disposable database only, after the credential and settings tests.
begin;
set session authorization ct_fixture_b;
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('11111111-2222-4333-8444-555555555555','fixed',50,200,3,1000,500);
insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('a',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12345,67890,'DOT789','USD',125,50,'R_100','DIGITOVER',1,'4',statement_timestamp());
do $$
begin
 if not exists(select 1 from copy_trading_private.paper_copy_intents where paper_only and not execution_authorized and not risk_reserved) then raise exception 'missing inert paper row'; end if;
 begin
 update copy_trading_private.paper_copy_intents set execution_authorized=true;
 raise exception 'execution mutation accepted';
 exception when insufficient_privilege then null;
 end;
 begin
 delete from copy_trading_private.paper_copy_intents;
 raise exception 'paper deletion accepted';
 exception when insufficient_privilege then null;
 end;
 begin
 insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('b',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12346,67891,'DOT789','USD',125,51,'R_100','DIGITOVER',1,'4',statement_timestamp());
 raise exception 'incorrect stake accepted';
 exception when check_violation then null;
 end;
 begin
 insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('c',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12346,67891,'DOT789','USD',125,50,'R_100','DIGITOVER',1,'4',statement_timestamp()-interval '31 seconds');
 raise exception 'stale purchase accepted';
 exception when check_violation then null;
 end;
end $$;
update copy_trading_private.follower_settings set revision=2,fixed_stake_minor=75 where revision=1;
do $$
begin
 begin
 insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('d',64),'11111111-2222-4333-8444-555555555555',2,'DOT456',12345,67892,'DOT789','USD',125,75,'R_100','DIGITOVER',1,'4',statement_timestamp());
 raise exception 'duplicate contract accepted after revision update';
 exception when unique_violation then null;
 end;
 begin
 insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('e',64),'11111111-2222-4333-8444-555555555555',2,'DOT456',12346,67890,'DOT789','USD',125,75,'R_100','DIGITOVER',1,'4',statement_timestamp());
 raise exception 'duplicate buy transaction accepted';
 exception when unique_violation then null;
 end;
end $$;
update copy_trading_private.follower_credentials set state='revoked',credential_envelope=null,revoked_at=statement_timestamp()
 where record_id='11111111-2222-4333-8444-555555555555';
do $$
begin
 begin
 insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('f',64),'11111111-2222-4333-8444-555555555555',2,'DOT456',12346,67892,'DOT789','USD',125,75,'R_100','DIGITOVER',1,'4',statement_timestamp());
 raise exception 'revoked enrollment accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('99999999-1111-4222-8333-444444444444','DOT789','demo','USD','DOT456','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('99999999-1111-4222-8333-444444444444','exact',200,3,1000,500);
do $$
begin
 begin
 insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values (repeat('b',64),'99999999-1111-4222-8333-444444444444',1,'DOT456',12345,67890,'DOT789','USD',125,125,'R_100','DIGITOVER',1,'4',statement_timestamp());
 raise exception 'replacement enrollment bypassed dedupe';
 exception when unique_violation then null;
 end;
end $$;
reset session authorization;
set session authorization ct_fixture_a;
do $$
begin
 if exists(select 1 from copy_trading_private.paper_copy_intents) then raise exception 'cross-tenant paper row leaked'; end if;
end $$;
reset session authorization;
set session authorization ct_fixture_guest;
do $$
begin
 begin
 perform count(*) from copy_trading_private.paper_copy_intents;
 raise exception 'guest accessed ledger';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
rollback;
