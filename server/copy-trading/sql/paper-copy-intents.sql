-- Reviewable paper-only ledger; apply after copy-settings.sql.
-- No live execution state, tokens, order dispatch or mutable claims.
begin;
create table copy_trading_private.paper_copy_intents (
 tenant_role name not null default session_user,
 intent_id text not null check (intent_id ~ '^[a-f0-9]{64}$'),
 record_id uuid not null,
 settings_revision integer not null check (settings_revision between 1 and 2147483647),
 master_account_id text not null check (master_account_id ~ '^[A-Za-z0-9_-]{1,128}$' and master_account_id !~* '_ADMIN_TEST$'),
 master_contract_id bigint not null check (master_contract_id between 1 and 9007199254740991),
 master_transaction_id bigint not null check (master_transaction_id between 1 and 9007199254740991),
 follower_account_id text not null check (follower_account_id ~ '^[A-Za-z0-9_-]{1,128}$' and follower_account_id !~* '_ADMIN_TEST$' and lower(follower_account_id)<>lower(master_account_id)),
 account_type text not null default 'demo' check (account_type='demo'),
 currency text not null check (currency ~ '^[A-Z0-9]{2,12}$'),
 master_stake_minor integer not null check (master_stake_minor between 1 and 100000000),
 stake_minor integer not null check (stake_minor between 1 and 100000000),
 market text not null check (market ~ '^[A-Za-z0-9_]{1,40}$'),
 contract_type text not null check (contract_type in ('DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER')),
 duration_ticks integer not null check (duration_ticks between 1 and 10),
 barrier text,
 purchase_at timestamptz not null,
 created_at timestamptz not null default statement_timestamp(),
 state text not null default 'paper_planned' check (state='paper_planned'),
 paper_only boolean not null default true check (paper_only),
 execution_authorized boolean not null default false check (not execution_authorized),
 website_origin_verified boolean not null default false check (not website_origin_verified),
 full_parameters_verified boolean not null default false check (not full_parameters_verified),
 risk_reserved boolean not null default false check (not risk_reserved),
 primary key (tenant_role,intent_id),
 unique (tenant_role,master_account_id,master_contract_id,follower_account_id),
 unique (tenant_role,master_account_id,master_transaction_id,follower_account_id),
 foreign key (tenant_role,record_id) references copy_trading_private.follower_credentials(tenant_role,record_id) on delete restrict,
 check ((contract_type in ('DIGITEVEN','DIGITODD') and barrier is null)
 or (contract_type in ('DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER') and barrier is not null and barrier ~ '^[0-9]$'
 and not (contract_type='DIGITOVER' and barrier='9') and not (contract_type='DIGITUNDER' and barrier='0')))
);
alter table copy_trading_private.paper_copy_intents enable row level security;
alter table copy_trading_private.paper_copy_intents force row level security;
revoke all on copy_trading_private.paper_copy_intents from public;
grant select on copy_trading_private.paper_copy_intents to copy_trading_store;
grant insert (intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,
 follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at)
 on copy_trading_private.paper_copy_intents to copy_trading_store;
create policy own_paper_intent_read on copy_trading_private.paper_copy_intents
 for select to copy_trading_store using (tenant_role=session_user);
create policy own_paper_intent_insert on copy_trading_private.paper_copy_intents
 for insert to copy_trading_store with check (tenant_role=session_user and tenant_role<>'copy_trading_store'::name
 and account_type='demo' and paper_only and not execution_authorized and not risk_reserved);
create function copy_trading_private.check_paper_intent_write()
 returns trigger language plpgsql security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 srow copy_trading_private.follower_settings%rowtype;
 expected bigint;
begin
 if new.tenant_role<>session_user then raise exception 'paper intent tenant mismatch' using errcode='42501'; end if;
 if new.purchase_at < statement_timestamp()-interval '30 seconds' or new.purchase_at > statement_timestamp()+interval '2 seconds' then
  raise exception 'stale paper purchase' using errcode='23514';
 end if;
 select s.* into srow
 from copy_trading_private.follower_credentials c
 join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 where c.tenant_role=new.tenant_role and c.record_id=new.record_id
 and c.account_id=new.follower_account_id and c.account_type='demo' and c.currency=new.currency
 and c.master_account_id=new.master_account_id and c.state='pending' and not c.execution_enabled
 and s.revision=new.settings_revision
 for share of c,s;
 if not found then raise exception 'current pending demo settings required' using errcode='42501'; end if;
 expected=case srow.sizing_mode when 'fixed' then srow.fixed_stake_minor
 when 'exact' then new.master_stake_minor
 when 'multiplier' then new.master_stake_minor::bigint*srow.multiplier_minor/100 end;
 if expected is null or new.stake_minor<>expected or new.stake_minor>srow.max_stake_minor or new.stake_minor>srow.stop_loss_minor then
  raise exception 'paper stake does not match current limits' using errcode='23514';
 end if;
 return new;
end;
$$;
revoke all on function copy_trading_private.check_paper_intent_write() from public;
grant execute on function copy_trading_private.check_paper_intent_write() to copy_trading_store;
create trigger enforce_paper_intent_write before insert on copy_trading_private.paper_copy_intents
 for each row execute function copy_trading_private.check_paper_intent_write();
commit;
