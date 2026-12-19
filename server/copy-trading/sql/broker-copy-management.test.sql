begin;
set session authorization ct_fixture_a;
insert into copy_trading_private.master_broker_broadcast(master_account_id,account_type,revision,action) values ('DOT9900','demo',1,'start'),('CR9900','real',1,'start');
insert into copy_trading_private.master_broker_broadcast(master_account_id,account_type,revision,action) values ('DOT9900','demo',2,'pause');
do $$
begin
 if (select state from copy_trading_private.master_broker_broadcast where master_account_id='DOT9900' and revision=2)<>'paused' then raise exception 'pause not durable';end if;
 begin
 insert into copy_trading_private.master_broker_broadcast(master_account_id,account_type,revision,action) values ('DOT9900','demo',3,'start');
 raise exception 'invalid transition accepted';
 exception when check_violation then null;end;
 begin
 insert into copy_trading_private.master_broker_broadcast(master_account_id,account_type,revision,action) values ('CR9900','real',3,'pause');
 raise exception 'invalid revision accepted';
 exception when check_violation then null;end;
end $$;
insert into copy_trading_private.follower_credentials(record_id,account_id,account_type,currency,master_account_id,consent_version,credential_envelope)
 values ('93999999-2222-4333-8444-555555555555','DOT9901','demo','USD','DOT9900','copy-trading-consent-v1',
 '{"version":1,"keyId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","iv":"aaaaaaaaaaaaaaaa","ciphertext":"aaaa","tag":"aaaaaaaaaaaaaaaaaaaaaa"}');
insert into copy_trading_private.follower_balance_shares(record_id,revision,allowed) values ('93999999-2222-4333-8444-555555555555',1,true);
insert into copy_trading_private.follower_balance_shares(record_id,revision,allowed) values ('93999999-2222-4333-8444-555555555555',2,false);
do $$
begin
 if (select allowed from copy_trading_private.follower_balance_shares order by revision desc limit 1) then raise exception 'sharing revoke not durable';end if;
 begin
 insert into copy_trading_private.follower_balance_shares(record_id,revision,allowed) values ('93999999-2222-4333-8444-555555555555',4,true);
 raise exception 'invalid preference revision accepted';
 exception when check_violation then null;end;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$
begin
 if exists(select 1 from copy_trading_private.master_broker_broadcast) or exists(select 1 from copy_trading_private.follower_balance_shares) then raise exception 'cross-tenant management data leaked';end if;
end $$;
reset session authorization;
rollback;
