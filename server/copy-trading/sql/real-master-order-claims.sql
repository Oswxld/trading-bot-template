begin;
create table copy_trading_private.real_master_order_claims (
 tenant_role name not null default session_user,
 operation_id uuid not null,
 account_id text not null check(account_id ~ '^[A-Za-z0-9_-]{1,128}$' and account_id !~* '_ADMIN_TEST$'),
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 stake_minor integer not null check(stake_minor between 1 and 100000000),
 currency text not null check(currency='USD'),
 account_type text not null default 'real' check(account_type='real'),
 claimed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_role,operation_id)
);
alter table copy_trading_private.real_master_order_claims enable row level security;
alter table copy_trading_private.real_master_order_claims force row level security;
revoke all on copy_trading_private.real_master_order_claims from public;
grant select on copy_trading_private.real_master_order_claims to copy_trading_store;
grant insert(operation_id,account_id,fingerprint,stake_minor,currency) on copy_trading_private.real_master_order_claims to copy_trading_store;
create policy own_real_claim_read on copy_trading_private.real_master_order_claims for select to copy_trading_store using(tenant_role=session_user);
create policy own_real_claim_insert on copy_trading_private.real_master_order_claims for insert to copy_trading_store
 with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name and account_type='real');
commit;
