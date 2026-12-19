-- Disposable database tests. No actual broker orders are placed.
begin;
set session authorization ct_fixture_a;
insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('34999999-2222-4333-8444-555555555555','DOT903','demo','USD','DOT900','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('34999999-2222-4333-8444-555555555555','fixed',50,50,1,100,100);
insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
 values ('34999999-2222-4333-8444-555555555555',1,'start',1,'demo-copy-consent-v1');
do $$
declare rec uuid:='34999999-2222-4333-8444-555555555555';
 o1 uuid:='35999999-2222-4333-8444-555555555555';
 o2 uuid:='36999999-2222-4333-8444-555555555555';
 o3 uuid:='37999999-2222-4333-8444-555555555555';
begin
 begin
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o1,rec,1,1,'1001','2001',clock_timestamp(),50,51,'R_100','DIGITOVER',1,'4');
 raise exception 'incorrect stake accepted';
 exception when check_violation then null;end;
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o1,rec,1,1,'1001','2001',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4');
 begin
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o2,rec,1,1,'1002','2002',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4');
 raise exception 'unsettled exposure failed to block second reservation';
 exception when check_violation then null;end;
 insert into copy_trading_private.demo_copy_receipts(order_id,contract_id,transaction_id,purchase_at)
 values(o1,'3001','4001',clock_timestamp());
 insert into copy_trading_private.demo_copy_settlements(order_id,sell_transaction_id,sell_price_minor,profit_minor)
 values(o1,'5001',0,-50);
 begin
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o2,rec,1,1,'1001','2001',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4');
 raise exception 'duplicate broker master event accepted';
 exception when unique_violation then null;end;
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o2,rec,1,1,'1002','2002',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4');
 insert into copy_trading_private.demo_copy_receipts(order_id,contract_id,transaction_id,purchase_at)
 values(o2,'3002','4002',clock_timestamp());
 insert into copy_trading_private.demo_copy_settlements(order_id,sell_transaction_id,sell_price_minor,profit_minor)
 values(o2,'5002',0,-50);
 begin
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o3,rec,1,1,'1003','2003',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4');
 raise exception 'loss limit exceeded';
 exception when check_violation then null;end;
 insert into copy_trading_private.demo_copy_controls(record_id,revision,action)
 values(rec,2,'pause');
 begin
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(o3,rec,1,1,'1003','2003',clock_timestamp(),50,50,'R_100','DIGITOVER',1,'4');
 raise exception 'paused permission accepted';
 exception when insufficient_privilege then null;end;
 if (select count(*) from copy_trading_private.demo_copy_orders)<>2 then raise exception 'unexpected demo order count';end if;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$
begin
 if exists(select 1 from copy_trading_private.demo_copy_orders) or exists(select 1 from copy_trading_private.demo_copy_receipts)
 or exists(select 1 from copy_trading_private.demo_copy_settlements) then raise exception 'cross tenant demo order history leaked';end if;
end $$;
reset session authorization;
rollback;
