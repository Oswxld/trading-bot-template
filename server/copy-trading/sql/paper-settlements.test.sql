-- Disposable database; all rows rolled back.
begin;
set session authorization ct_fixture_b;
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('11111111-2222-4333-8444-555555555555','fixed',50,75,1,75,100);
insert into copy_trading_private.paper_sessions(session_id,record_id,settings_revision,initial_balance_minor)
 values ('22222222-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555555',1,1000);
insert into copy_trading_private.paper_copy_intents
 (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 values
 (repeat('a',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12345,67890,'DOT789','USD',125,50,'R_100','DIGITOVER',2,'4',statement_timestamp()),
 (repeat('b',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12346,67891,'DOT789','USD',125,50,'R_100','DIGITODD',1,null,statement_timestamp()),
 (repeat('c',64),'11111111-2222-4333-8444-555555555555',1,'DOT456',12347,67892,'DOT789','USD',125,50,'R_100','DIGITEVEN',1,null,statement_timestamp());
insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values ('22222222-2222-4333-8444-555555555555',repeat('a',64),90,10);
do $$
begin
 begin
 insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('a',64),'R_100',array[11,13]::bigint[],array[1,9]);
 raise exception 'gap accepted';
 exception when check_violation then null;
 end;
 begin
 insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('a',64),'R_50',array[11,12]::bigint[],array[1,9]);
 raise exception 'wrong market accepted';
 exception when check_violation then null;
 end;
 begin
 insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('a',64),'R_100',array[11,12]::bigint[],array[1,null]::integer[]);
 raise exception 'null digit accepted';
 exception when check_violation then null;
 end;
 begin
 insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values('22222222-2222-4333-8444-555555555555',repeat('b',64),90,20);
 raise exception 'incomplete trace released stake';
 exception when check_violation then null;
 end;
end $$;
insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('a',64),'R_100',array[11,12]::bigint[],array[1,9]);
do $$
begin
 if not exists(select 1 from copy_trading_private.paper_settlements where intent_id=repeat('a',64) and win and profit_minor=40 and simulated and not execution_authorized) then raise exception 'incorrect hypothetical win'; end if;
 begin
 insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('a',64),'R_100',array[11,12]::bigint[],array[1,0]);
 raise exception 'duplicate settlement accepted';
 exception when unique_violation then null;
 end;
 begin
 update copy_trading_private.paper_settlements set profit_minor=999;
 raise exception 'settlement mutable';
 exception when insufficient_privilege then null;
 end;
end $$;
-- Released capacity allows a second reservation. Its loss gives net -10,
-- leaving only 65 of loss budget; a third 50-stake reservation is allowed.
insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values('22222222-2222-4333-8444-555555555555',repeat('b',64),90,20);
insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('b',64),'R_100',array[21]::bigint[],array[2]);
do $$
begin
 if not exists(select 1 from copy_trading_private.paper_settlements where intent_id=repeat('b',64) and not win and profit_minor=-50) then raise exception 'incorrect hypothetical loss'; end if;
 if (select sum(profit_minor) from copy_trading_private.paper_settlements)<>-10 then raise exception 'net P/L wrong'; end if;
end $$;
insert into copy_trading_private.paper_reservations(session_id,intent_id,hypothetical_payout_minor,opening_sequence)
 values('22222222-2222-4333-8444-555555555555',repeat('c',64),90,30);
update copy_trading_private.follower_credentials set state='revoked',credential_envelope=null,revoked_at=statement_timestamp()
 where record_id='11111111-2222-4333-8444-555555555555';
insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('c',64),'R_100',array[31]::bigint[],array[2]);
reset session authorization;
set session authorization ct_fixture_a;
do $$
begin
 if exists(select 1 from copy_trading_private.paper_settlements) then raise exception 'cross-tenant settlement leaked'; end if;
 begin
 insert into copy_trading_private.paper_settlements(intent_id,market,tick_sequences,tick_digits)
 values(repeat('a',64),'R_100',array[11,12]::bigint[],array[1,9]);
 raise exception 'cross-tenant settlement accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
reset session authorization;
rollback;
