-- Disposable fixtures only.
begin;
set session authorization ct_fixture_b;
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('11111111-2222-4333-8444-555555555555','fixed',50,75,3,75,500);
insert into copy_trading_private.paper_sessions(session_id,record_id,settings_revision,initial_balance_minor)
 values ('22222222-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555555',1,1000);
insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values
 (repeat('a',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12345,67890,'DOT789','USD',125,50,'R_100','DIGITOVER',1,'4',statement_timestamp()),
 (repeat('b',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12346,67891,'DOT789','USD',125,50,'R_100','DIGITOVER',1,'4',statement_timestamp());
insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values ('22222222-2222-4333-8444-555555555555',repeat('a',64),90,10);
do $$
begin
 if not exists(select 1 from copy_trading_private.paper_sessions where account_id='DOT789' and max_stake_minor=75 and simulated and not execution_authorized) then raise exception 'wrong bound paper session'; end if;
 if not exists(select 1 from copy_trading_private.paper_reservations where stake_minor=50 and simulated and not execution_authorized) then raise exception 'wrong paper reservation'; end if;
 begin
 insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values ('22222222-2222-4333-8444-555555555555',repeat('b',64),90,10);
 raise exception 'aggregate loss cap bypassed';
 exception when check_violation then null;
 end;
 begin
 insert into copy_trading_private.paper_sessions(session_id,record_id,settings_revision,initial_balance_minor)
 values ('33333333-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555555',1,1000);
 raise exception 'duplicate account session accepted';
 exception when unique_violation then null;
 end;
 begin
 update copy_trading_private.paper_reservations set execution_authorized=true;
 raise exception 'execution flag writable';
 exception when insufficient_privilege then null;
 end;
 begin
 delete from copy_trading_private.paper_reservations;
 raise exception 'reservation deletion allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
update copy_trading_private.follower_settings set revision=2 where revision=1;
do $$
begin
 begin
 insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values ('22222222-2222-4333-8444-555555555555',repeat('b',64),90,10);
 raise exception 'stale revision accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
update copy_trading_private.follower_credentials set state='revoked',credential_envelope=null,revoked_at=statement_timestamp()
 where record_id='11111111-2222-4333-8444-555555555555';
do $$
begin
 begin
 insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values ('22222222-2222-4333-8444-555555555555',repeat('b',64),90,10);
 raise exception 'revoked enrollment accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
set session authorization ct_fixture_a;
do $$
begin
 if exists(select 1 from copy_trading_private.paper_sessions) or exists(select 1 from copy_trading_private.paper_reservations) then raise exception 'tenant leak'; end if;
end $$;
reset session authorization;
set session authorization ct_fixture_guest;
do $$
begin
 begin
 perform count(*) from copy_trading_private.paper_reservations;
 raise exception 'guest reservation access';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
rollback;
