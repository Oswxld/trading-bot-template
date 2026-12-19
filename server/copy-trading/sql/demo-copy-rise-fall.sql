-- Apply after demo-copy-orders.sql, before enabling the expanded master route.
-- Expand only the two contract-term constraints; tenant isolation, consent,
-- maximum exposure, stake limits and duplicate-order protection are unchanged.
begin;
alter table copy_trading_private.demo_copy_orders
 drop constraint demo_copy_orders_contract_type_check,
 drop constraint demo_copy_orders_check,
 add constraint demo_copy_orders_supported_contract_check
  check (contract_type in ('DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT')),
 add constraint demo_copy_orders_supported_barrier_check
  check ((contract_type in ('DIGITEVEN','DIGITODD','CALL','PUT') and barrier is null)
    or (contract_type in ('DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER') and barrier is not null and barrier ~ '^[0-9]$'
      and not (contract_type='DIGITOVER' and barrier='9') and not (contract_type='DIGITUNDER' and barrier='0')));
commit;
