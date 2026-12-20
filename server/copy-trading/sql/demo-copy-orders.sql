-- Durable demo broker order reservations and broker receipts. No paper balances.
-- Apply after demo-copy-consent.sql. This does not enable a broker transport.
begin;
create table copy_trading_private.demo_copy_orders (
 tenant_role name not null default session_user,
 order_id uuid not null,
 record_id uuid not null,
 follower_account_id text not null,
 master_account_id text not null,
 settings_revision integer not null check(settings_revision>0),
 consent_revision integer not null check(consent_revision>0),
 currency text not null check(currency ~ '^[A-Z0-9]{2,12}$'),
 master_contract_id text not null check(master_contract_id ~ '^[1-9][0-9]{0,15}$'),
 master_transaction_id text not null check(master_transaction_id ~ '^[1-9][0-9]{0,15}$'),
 master_purchase_at timestamptz not null,
 master_stake_minor integer not null check(master_stake_minor between 1 and 100000000),
 stake_minor integer not null check(stake_minor between 1 and 100000000),
 market text not null check(market ~ '^[A-Za-z0-9_]{1,40}$'),
 contract_type text not null check(contract_type in ('DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER')),
 duration_ticks integer not null check(duration_ticks between 1 and 10),
 barrier text,
 reserved_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,order_id),
 foreign key(tenant_role,record_id) references copy_trading_private.follower_credentials(tenant_role,record_id),
 unique(tenant_role,master_account_id,master_contract_id,follower_account_id),
 unique(tenant_role,master_account_id,master_transaction_id,follower_account_id),
 check ((contract_type in ('DIGITEVEN','DIGITODD') and barrier is null)
 or (contract_type in ('DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER') and barrier is not null and barrier ~ '^[0-9]$'
  and not (contract_type='DIGITOVER' and barrier='9') and not (contract_type='DIGITUNDER' and barrier='0')))
);
create table copy_trading_private.demo_copy_receipts (
 tenant_role name not null default session_user,
 order_id uuid not null,
 follower_account_id text not null,
 contract_id text not null check(contract_id ~ '^[1-9][0-9]{0,15}$'),
 transaction_id text not null check(transaction_id ~ '^[1-9][0-9]{0,15}$'),
 purchase_at timestamptz not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,order_id),
 foreign key(tenant_role,order_id) references copy_trading_private.demo_copy_orders(tenant_role,order_id),
 unique(tenant_role,follower_account_id,contract_id),
 unique(tenant_role,follower_account_id,transaction_id)
);
create table copy_trading_private.demo_copy_settlements (
 tenant_role name not null default session_user,
 order_id uuid not null,
 follower_account_id text not null,
 sell_transaction_id text not null check(sell_transaction_id ~ '^[1-9][0-9]{0,15}$'),
 sell_price_minor integer not null check(sell_price_minor between 0 and 100000000),
 profit_minor integer not null check(profit_minor between -100000000 and 100000000),
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,order_id),
 foreign key(tenant_role,order_id) references copy_trading_private.demo_copy_receipts(tenant_role,order_id),
 unique(tenant_role,follower_account_id,sell_transaction_id)
);
alter table copy_trading_private.demo_copy_orders enable row level security;
alter table copy_trading_private.demo_copy_orders force row level security;
alter table copy_trading_private.demo_copy_receipts enable row level security;
alter table copy_trading_private.demo_copy_receipts force row level security;
alter table copy_trading_private.demo_copy_settlements enable row level security;
alter table copy_trading_private.demo_copy_settlements force row level security;
revoke all on copy_trading_private.demo_copy_orders,copy_trading_private.demo_copy_receipts,copy_trading_private.demo_copy_settlements from public;
grant select on copy_trading_private.demo_copy_orders,copy_trading_private.demo_copy_receipts,copy_trading_private.demo_copy_settlements to copy_trading_store;
grant insert(order_id,record_id,settings_revision,consent_revision,master_contract_id,master_transaction_id,master_purchase_at,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier)
 on copy_trading_private.demo_copy_orders to copy_trading_store;
grant insert(order_id,contract_id,transaction_id,purchase_at) on copy_trading_private.demo_copy_receipts to copy_trading_store;
grant insert(order_id,sell_transaction_id,sell_price_minor,profit_minor) on copy_trading_private.demo_copy_settlements to copy_trading_store;
create policy demo_order_read on copy_trading_private.demo_copy_orders for select to copy_trading_store using(tenant_role=session_user);
create policy demo_order_insert on copy_trading_private.demo_copy_orders for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name);
create policy demo_receipt_read on copy_trading_private.demo_copy_receipts for select to copy_trading_store using(tenant_role=session_user);
create policy demo_receipt_insert on copy_trading_private.demo_copy_receipts for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name);
create policy demo_settlement_read on copy_trading_private.demo_copy_settlements for select to copy_trading_store using(tenant_role=session_user);
create policy demo_settlement_insert on copy_trading_private.demo_copy_settlements for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name);

create function copy_trading_private.reserve_demo_copy_order()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 follower copy_trading_private.follower_credentials%rowtype;
 settings copy_trading_private.follower_settings%rowtype;
 control copy_trading_private.demo_copy_controls%rowtype;
 expected_stake bigint; exposure bigint; active_count bigint; realized bigint;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted demo order context required' using errcode='42501';
 end if;
 select * into follower from copy_trading_private.follower_credentials
 where tenant_role=new.tenant_role and record_id=new.record_id and account_type='demo';
 if not found then raise exception 'demo follower required' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('demo-copy-v1:'||new.tenant_role::text||':'||follower.account_id,0));
 select * into follower from copy_trading_private.follower_credentials
 where tenant_role=new.tenant_role and record_id=new.record_id and account_type='demo' and state='pending'
 and not execution_enabled and credential_envelope is not null for share;
 if not found then raise exception 'pending demo credential required' using errcode='42501'; end if;
 select * into settings from copy_trading_private.follower_settings
 where tenant_role=new.tenant_role and record_id=new.record_id and revision=new.settings_revision for share;
 if not found then raise exception 'current risk settings required' using errcode='42501'; end if;
 select * into control from copy_trading_private.demo_copy_controls
 where tenant_role=new.tenant_role and record_id=new.record_id order by revision desc limit 1;
 if not found or control.state<>'active' or control.revision<>new.consent_revision
 or control.settings_revision<>new.settings_revision or control.consent_version is distinct from 'demo-copy-consent-v1'
 or new.master_purchase_at<control.changed_at or new.master_purchase_at<clock_timestamp()-interval '30 seconds'
 or new.master_purchase_at>clock_timestamp()+interval '2 seconds' then
  raise exception 'current demo permission and fresh master order required' using errcode='42501';
 end if;
 expected_stake=case settings.sizing_mode when 'fixed' then settings.fixed_stake_minor
 when 'exact' then new.master_stake_minor when 'multiplier' then new.master_stake_minor::bigint*settings.multiplier_minor/100 else null end;
 if expected_stake is null or expected_stake<1 or expected_stake<>new.stake_minor or expected_stake>settings.max_stake_minor then
  raise exception 'stake outside demo copy settings' using errcode='23514';
 end if;
 -- Account-level budget is intentionally not reset by consent or replacement enrollment.
 -- Every missing/unknown receipt remains reserved until verified settlement.
 select coalesce(sum(o.stake_minor) filter(where s.order_id is null),0),
 count(*) filter(where s.order_id is null),coalesce(sum(s.profit_minor),0)
 into exposure,active_count,realized
 from copy_trading_private.demo_copy_orders o left join copy_trading_private.demo_copy_settlements s
 on s.tenant_role=o.tenant_role and s.order_id=o.order_id
 where o.tenant_role=new.tenant_role and o.follower_account_id=follower.account_id and o.currency=follower.currency;
 if active_count>=settings.max_concurrent or realized>=settings.take_profit_minor
 or greatest(0,-realized)+exposure+expected_stake>settings.stop_loss_minor then
  raise exception 'demo copy risk limit reached' using errcode='23514';
 end if;
 new.follower_account_id=follower.account_id;new.master_account_id=follower.master_account_id;new.currency=follower.currency;
 new.reserved_at=clock_timestamp();
 return new;
end; $$;
create function copy_trading_private.bind_demo_copy_receipt()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare o copy_trading_private.demo_copy_orders%rowtype;
begin
 if new.tenant_role<>session_user then raise exception 'restricted context required' using errcode='42501'; end if;
 select * into o from copy_trading_private.demo_copy_orders where tenant_role=new.tenant_role and order_id=new.order_id;
 if not found then raise exception 'demo order unavailable' using errcode='42501'; end if;
 if new.purchase_at<o.reserved_at-interval '2 seconds' or new.purchase_at>o.reserved_at+interval '20 seconds'
 or new.purchase_at>clock_timestamp()+interval '2 seconds' then raise exception 'receipt outside order window' using errcode='23514'; end if;
 new.follower_account_id=o.follower_account_id;new.recorded_at=clock_timestamp();return new;
end; $$;
create function copy_trading_private.bind_demo_copy_settlement()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare o copy_trading_private.demo_copy_orders%rowtype; r copy_trading_private.demo_copy_receipts%rowtype;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then raise exception 'restricted context required' using errcode='42501'; end if;
 select * into o from copy_trading_private.demo_copy_orders where tenant_role=new.tenant_role and order_id=new.order_id;
 if not found then raise exception 'demo order unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('demo-copy-v1:'||new.tenant_role::text||':'||o.follower_account_id,0));
 select * into r from copy_trading_private.demo_copy_receipts where tenant_role=new.tenant_role and order_id=new.order_id;
 if not found or new.sell_transaction_id=r.transaction_id or new.profit_minor<>new.sell_price_minor-o.stake_minor then
  raise exception 'inconsistent broker settlement' using errcode='23514';
 end if;
 new.follower_account_id=o.follower_account_id;new.recorded_at=clock_timestamp();return new;
end; $$;
revoke all on function copy_trading_private.reserve_demo_copy_order() from public;
revoke all on function copy_trading_private.bind_demo_copy_receipt() from public;
revoke all on function copy_trading_private.bind_demo_copy_settlement() from public;
grant execute on function copy_trading_private.reserve_demo_copy_order() to copy_trading_store;
grant execute on function copy_trading_private.bind_demo_copy_receipt() to copy_trading_store;
grant execute on function copy_trading_private.bind_demo_copy_settlement() to copy_trading_store;
create trigger reserve_demo_copy_order before insert on copy_trading_private.demo_copy_orders for each row execute function copy_trading_private.reserve_demo_copy_order();
create trigger bind_demo_copy_receipt before insert on copy_trading_private.demo_copy_receipts for each row execute function copy_trading_private.bind_demo_copy_receipt();
create trigger bind_demo_copy_settlement before insert on copy_trading_private.demo_copy_settlements for each row execute function copy_trading_private.bind_demo_copy_settlement();
commit;
