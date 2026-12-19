begin;
set session authorization ct_fixture_a;
insert into copy_trading_private.master_order_claims(operation_id,account_id,fingerprint,stake_minor,currency) values('11111111-2222-4333-8444-555555555555','DOT100',repeat('a',64),50,'USD');
do $$ begin
 if (select count(*) from copy_trading_private.master_order_claims)<>1 then raise exception 'missing claim'; end if;
 begin
  insert into copy_trading_private.master_order_claims(operation_id,account_id,fingerprint,stake_minor,currency) values('11111111-2222-4333-8444-555555555555','DOT100',repeat('b',64),50,'USD');
  raise exception 'duplicate accepted';
 exception when unique_violation then null; end;
 begin
  delete from copy_trading_private.master_order_claims;
  raise exception 'delete accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset session authorization;
set session authorization ct_fixture_b;
do $$ begin
 if exists(select 1 from copy_trading_private.master_order_claims) then raise exception 'tenant leak'; end if;
end $$;
reset session authorization;
rollback;
