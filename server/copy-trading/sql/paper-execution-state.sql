-- Reviewable paper-only schema. Apply after paper-copy-intents.sql.
begin;
create table copy_trading_private.paper_sessions (
 tenant_role name not null default session_user,
 session_id uuid not null,
 record_id uuid not null,
 settings_revision integer not null check (settings_revision>0),
 account_id text not null,
 currency text not null,
 account_type text not null default 'demo' check(account_type='demo'),
 initial_balance_minor integer not null check(initial_balance_minor between 1 and 100000000),
 max_stake_minor integer not null check(max_stake_minor between 1 and 100000000),
 max_concurrent integer not null check(max_concurrent between 1 and 100),
 stop_loss_minor integer not null check(stop_loss_minor between 1 and 100000000),
 take_profit_minor integer not null check(take_profit_minor between 1 and 100000000),
 simulated boolean not null default true check(simulated),
 execution_authorized boolean not null default false check(not execution_authorized),
 created_at timestamptz not null default statement_timestamp(),
 primary key(tenant_role,session_id),
 foreign key(tenant_role,record_id) references copy_trading_private.follower_credentials(tenant_role,record_id),
 check(max_stake_minor<=stop_loss_minor)
);
create unique index one_paper_session_per_account on copy_trading_private.paper_sessions(tenant_role,lower(account_id));
alter table copy_trading_private.paper_sessions enable row level security;
alter table copy_trading_private.paper_sessions force row level security;
revoke all on copy_trading_private.paper_sessions from public;
grant select on copy_trading_private.paper_sessions to copy_trading_store;
grant insert(session_id,record_id,settings_revision,initial_balance_minor) on copy_trading_private.paper_sessions to copy_trading_store;
create policy paper_session_read on copy_trading_private.paper_sessions for select to copy_trading_store using(tenant_role=session_user);
create policy paper_session_insert on copy_trading_private.paper_sessions for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name and simulated and not execution_authorized);
create function copy_trading_private.bind_paper_session()
 returns trigger language plpgsql security invoker set search_path=pg_catalog,copy_trading_private as $$
begin
 if new.tenant_role<>session_user then raise exception 'tenant mismatch' using errcode='42501'; end if;
 select c.account_id,c.currency,s.max_stake_minor,s.max_concurrent,s.stop_loss_minor,s.take_profit_minor
 into new.account_id,new.currency,new.max_stake_minor,new.max_concurrent,new.stop_loss_minor,new.take_profit_minor
 from copy_trading_private.follower_credentials c
 join copy_trading_private.follower_settings s on s.tenant_role=c.tenant_role and s.record_id=c.record_id
 where c.tenant_role=new.tenant_role and c.record_id=new.record_id and c.account_type='demo'
 and c.state='pending' and not c.execution_enabled and s.revision=new.settings_revision
 for share of c,s;
 if not found then raise exception 'pending demo settings required' using errcode='42501'; end if;
 return new;
end;
$$;
revoke all on function copy_trading_private.bind_paper_session() from public;
grant execute on function copy_trading_private.bind_paper_session() to copy_trading_store;
create trigger bind_paper_session before insert on copy_trading_private.paper_sessions
 for each row execute function copy_trading_private.bind_paper_session();

create table copy_trading_private.paper_reservations (
 tenant_role name not null default session_user,
 session_id uuid not null,
 intent_id text not null,
 stake_minor integer not null check(stake_minor between 1 and 100000000),
 hypothetical_payout_minor integer not null check(hypothetical_payout_minor between 2 and 100000000),
 opening_sequence bigint not null check(opening_sequence between 0 and 9007199254740981),
 state text not null default 'reserved' check(state='reserved'),
 simulated boolean not null default true check(simulated),
 execution_authorized boolean not null default false check(not execution_authorized),
 created_at timestamptz not null default statement_timestamp(),
 primary key(tenant_role,intent_id),
 foreign key(tenant_role,session_id) references copy_trading_private.paper_sessions(tenant_role,session_id),
 foreign key(tenant_role,intent_id) references copy_trading_private.paper_copy_intents(tenant_role,intent_id),
 check(hypothetical_payout_minor>stake_minor)
);
create index paper_reservations_session on copy_trading_private.paper_reservations(tenant_role,session_id);
alter table copy_trading_private.paper_reservations enable row level security;
alter table copy_trading_private.paper_reservations force row level security;
revoke all on copy_trading_private.paper_reservations from public;
grant select on copy_trading_private.paper_reservations to copy_trading_store;
grant insert(session_id,intent_id,hypothetical_payout_minor,opening_sequence) on copy_trading_private.paper_reservations to copy_trading_store;
create policy paper_reservation_read on copy_trading_private.paper_reservations for select to copy_trading_store using(tenant_role=session_user);
create policy paper_reservation_insert on copy_trading_private.paper_reservations for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name and simulated and not execution_authorized);
create function copy_trading_private.reserve_paper_stake()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 sess copy_trading_private.paper_sessions%rowtype;
 reserved bigint;
 open_count bigint;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper reservation context required' using errcode='42501';
 end if;
 select * into sess from copy_trading_private.paper_sessions
 where tenant_role=new.tenant_role and session_id=new.session_id;
 if not found then raise exception 'paper session unavailable' using errcode='42501'; end if;
 -- Lock the enrollment first. All reservations for this account/session
 -- serialize here. Volatile trigger queries see fresh READ COMMITTED data.
 perform 1 from copy_trading_private.follower_credentials c
 where c.tenant_role=sess.tenant_role and c.record_id=sess.record_id and c.account_id=sess.account_id
 and c.currency=sess.currency and c.account_type='demo' and c.state='pending' and not c.execution_enabled
 for update;
 if not found then raise exception 'pending enrollment required' using errcode='42501'; end if;
 perform 1 from copy_trading_private.follower_settings s
 where s.tenant_role=sess.tenant_role and s.record_id=sess.record_id and s.revision=sess.settings_revision
 for share;
 if not found then raise exception 'settings revision changed' using errcode='42501'; end if;
 select i.stake_minor into new.stake_minor from copy_trading_private.paper_copy_intents i
 where i.tenant_role=sess.tenant_role and i.intent_id=new.intent_id and i.record_id=sess.record_id
 and i.follower_account_id=sess.account_id and i.currency=sess.currency and i.account_type='demo'
 and i.settings_revision=sess.settings_revision and i.created_at>=sess.created_at
 and i.paper_only and not i.execution_authorized and not i.risk_reserved;
 if not found then raise exception 'matching paper intent required' using errcode='42501'; end if;
 select coalesce(sum(r.stake_minor),0),count(*) into reserved,open_count
 from copy_trading_private.paper_reservations r where r.tenant_role=sess.tenant_role and r.session_id=sess.session_id;
 if new.stake_minor>sess.max_stake_minor or open_count>=sess.max_concurrent
 or reserved+new.stake_minor>sess.stop_loss_minor or reserved+new.stake_minor>sess.initial_balance_minor then
  raise exception 'paper risk capacity exceeded' using errcode='23514';
 end if;
 return new;
end;
$$;
revoke all on function copy_trading_private.reserve_paper_stake() from public;
grant execute on function copy_trading_private.reserve_paper_stake() to copy_trading_store;
create trigger reserve_paper_stake before insert on copy_trading_private.paper_reservations
 for each row execute function copy_trading_private.reserve_paper_stake();
commit;
