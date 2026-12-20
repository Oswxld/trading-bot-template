begin;
set session authorization ct_fixture_a;
insert into copy_trading_private.real_master_order_claims(operation_id,account_id,fingerprint,stake_minor,currency)
 values('38999999-2222-4333-8444-555555555555','CR900',repeat('a',64),50,'USD');
do $$
begin
 if (select count(*) from copy_trading_private.real_master_order_claims where account_type='real')<>1 then raise exception 'real claim missing';end if;
 begin
 insert into copy_trading_private.real_master_order_claims(operation_id,account_id,fingerprint,stake_minor,currency)
 values('38999999-2222-4333-8444-555555555555','CR900',repeat('a',64),50,'USD');
 raise exception 'duplicate claim accepted';
 exception when unique_violation then null;end;
 begin
 delete from copy_trading_private.real_master_order_claims;
 raise exception 'master claim deletion allowed';
 exception when insufficient_privilege then null;end;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$ begin if exists(select 1 from copy_trading_private.real_master_order_claims) then raise exception 'cross tenant real master claim';end if;end $$;
reset session authorization;
rollback;
