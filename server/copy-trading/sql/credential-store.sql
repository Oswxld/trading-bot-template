-- Reviewable PostgreSQL schema, NOT an applied production migration.
-- Run as the dedicated database administrator after choosing a target DB.
-- Each site must use its own restricted LOGIN role and direct/session-bound
-- connection. Never use postgres, service_role, or a shared tenant login.
begin;
create role copy_trading_store nologin nosuperuser nocreatedb nocreaterole nobypassrls;
create schema copy_trading_private;
revoke all on schema copy_trading_private from public;
grant usage on schema copy_trading_private to copy_trading_store;
create table copy_trading_private.follower_credentials (
 tenant_role name not null default session_user,
 record_id uuid not null,
 account_id text not null check (account_id ~ '^[A-Za-z0-9_-]{1,128}$' and account_id !~* '_ADMIN_TEST$'),
 account_type text not null check (account_type in ('real','demo')),
 currency text not null check (currency ~ '^[A-Z0-9]{2,12}$'),
 master_account_id text not null check (master_account_id ~ '^[A-Za-z0-9_-]{1,128}$' and lower(master_account_id) <> lower(account_id)),
 consent_version text not null check (consent_version = 'copy-trading-consent-v1'),
 consent_at timestamptz not null default statement_timestamp(),
 credential_revision integer not null default 1 check (credential_revision = 1),
 credential_envelope jsonb check (
   jsonb_typeof(credential_envelope) = 'object'
   and credential_envelope ?& array['version','keyId','iv','ciphertext','tag']
   and credential_envelope - array['version','keyId','iv','ciphertext','tag'] = '{}'::jsonb
   and credential_envelope->'version' = '1'::jsonb
   and jsonb_typeof(credential_envelope->'keyId') = 'string'
   and credential_envelope->>'keyId' ~ '^[a-f0-9]{32}$'
   and jsonb_typeof(credential_envelope->'iv') = 'string'
   and credential_envelope->>'iv' ~ '^[A-Za-z0-9_-]{16}$'
   and jsonb_typeof(credential_envelope->'tag') = 'string'
   and credential_envelope->>'tag' ~ '^[A-Za-z0-9_-]{22}$'
   and jsonb_typeof(credential_envelope->'ciphertext') = 'string'
   and length(credential_envelope->>'ciphertext') between 2 and 10923
   and credential_envelope->>'ciphertext' ~ '^[A-Za-z0-9_-]+$'
 ),
 state text not null default 'pending' check (state in ('pending','revoked')),
 revoked_at timestamptz,
 execution_enabled boolean not null default false check (execution_enabled = false),
 primary key (tenant_role,record_id),
 check ((state = 'pending' and credential_envelope is not null and revoked_at is null)
    or (state = 'revoked' and credential_envelope is null and revoked_at is not null and revoked_at >= consent_at))
);
create unique index one_pending_follower_credential on copy_trading_private.follower_credentials (tenant_role,account_id,account_type) where state = 'pending';
alter table copy_trading_private.follower_credentials enable row level security;
alter table copy_trading_private.follower_credentials force row level security;
revoke all on copy_trading_private.follower_credentials from public;
-- Only INSERT, SELECT and a one-way revocation transition are permitted.
grant select, insert on copy_trading_private.follower_credentials to copy_trading_store;
grant update (credential_envelope,state,revoked_at) on copy_trading_private.follower_credentials to copy_trading_store;
create policy own_tenant_read on copy_trading_private.follower_credentials
 for select to copy_trading_store using (tenant_role = session_user);
create policy own_tenant_insert on copy_trading_private.follower_credentials
 for insert to copy_trading_store with check (
 tenant_role = session_user and tenant_role <> 'copy_trading_store'::name
 and state = 'pending' and not execution_enabled
 );
create policy own_pending_revoke on copy_trading_private.follower_credentials
 for update to copy_trading_store
 using (tenant_role = session_user and state = 'pending' and not execution_enabled)
 with check (tenant_role = session_user and state = 'revoked' and credential_envelope is null and revoked_at is not null and not execution_enabled);
commit;
