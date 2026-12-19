-- Disposable PostgreSQL only. Exercise demo reservation constraints, not trades.
begin;
set session authorization ct_fixture_a;
insert into copy_trading_private.follower_credentials
 (record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('34999999-2222-4333-8444-555555555556','DOT904','demo','USD','DOT900','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
insert into copy_trading_private.follower_settings
 (record_id,sizing_mode,fixed_stake_minor,max_stake_minor,max_concurrent,stop_loss_minor,take_profit_minor)
 values ('34999999-2222-4333-8444-555555555556','fixed',50,50,2,100,100);
insert into copy_trading_private.demo_copy_controls(record_id,revision,action,settings_revision,consent_version)
 values ('34999999-2222-4333-8444-555555555556',1,'start',1,'demo-copy-consent-v1');
do $$
declare rec uuid:='34999999-2222-4333-8444-555555555556';
 invalid uuid:='35999999-2222-4333-8444-555555555556';
 call_order uuid:='36999999-2222-4333-8444-555555555556';
 put_order uuid:='37999999-2222-4333-8444-555555555556';
 kind text;
begin
 foreach kind in array array['CALL','PUT','DIGITEVEN','DIGITODD'] loop
  begin
   insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
   values(invalid,rec,1,1,'1010','2010',clock_timestamp(),50,50,'R_100',kind,5,'4');
   raise exception 'barrier accepted for %',kind;
  exception when check_violation then null; end;
 end loop;
 begin
  insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
  values(invalid,rec,1,1,'1010','2010',clock_timestamp(),50,50,'R_100','MULTUP',5,null);
  raise exception 'unsupported contract accepted';
 exception when check_violation then null; end;
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(call_order,rec,1,1,'1011','2011',clock_timestamp(),50,50,'R_100','CALL',5,null);
 insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 values(put_order,rec,1,1,'1012','2012',clock_timestamp(),50,50,'R_100','PUT',5,null);
 begin
  insert into copy_trading_private.demo_copy_orders(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
  values(invalid,rec,1,1,'1013','2013',clock_timestamp(),50,50,'R_100','CALL',5,null);
  raise exception 'risk capacity was bypassed';
 exception when check_violation then null; end;
 if (select count(*) from copy_trading_private.demo_copy_orders where record_id=rec and barrier is null and contract_type in ('CALL','PUT'))<>2 then
  raise exception 'expected exactly two verified contract-term reservations';
 end if;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$begin
 if exists(select 1 from copy_trading_private.demo_copy_orders) then
  raise exception 'cross-tenant Rise/Fall reservations leaked';
 end if;
end$$;
reset session authorization;
rollback;
