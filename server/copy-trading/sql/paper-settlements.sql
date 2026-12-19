-- Append-only hypothetical settlements. Apply after paper-execution-state.sql.
begin;
create table copy_trading_private.paper_settlements (
 tenant_role name not null default session_user,
 intent_id text not null,
 market text not null,
 tick_sequences bigint[] not null,
 tick_digits integer[] not null,
 session_id uuid not null,
 win boolean not null,
 profit_minor integer not null check(profit_minor between -100000000 and 100000000),
 simulated boolean not null default true check(simulated),
 execution_authorized boolean not null default false check(not execution_authorized),
 created_at timestamptz not null default statement_timestamp(),
 primary key(tenant_role,intent_id),
 foreign key(tenant_role,intent_id) references copy_trading_private.paper_reservations(tenant_role,intent_id),
 foreign key(tenant_role,session_id) references copy_trading_private.paper_sessions(tenant_role,session_id),
 check(cardinality(tick_sequences) between 1 and 10 and cardinality(tick_digits)=cardinality(tick_sequences))
);
alter table copy_trading_private.paper_settlements enable row level security;
alter table copy_trading_private.paper_settlements force row level security;
revoke all on copy_trading_private.paper_settlements from public;
grant select on copy_trading_private.paper_settlements to copy_trading_store;
grant insert(intent_id,market,tick_sequences,tick_digits) on copy_trading_private.paper_settlements to copy_trading_store;
create policy own_paper_settlement_read on copy_trading_private.paper_settlements for select to copy_trading_store using(tenant_role=session_user);
create policy own_paper_settlement_insert on copy_trading_private.paper_settlements for insert to copy_trading_store with check(tenant_role=session_user and tenant_role<>'copy_trading_store'::name and simulated and not execution_authorized);
create function copy_trading_private.derive_paper_settlement()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 r copy_trading_private.paper_reservations%rowtype;
 i copy_trading_private.paper_copy_intents%rowtype;
 n integer;
 digit integer;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper settlement context required' using errcode='42501';
 end if;
 select * into r from copy_trading_private.paper_reservations where tenant_role=new.tenant_role and intent_id=new.intent_id;
 if not found then raise exception 'paper reservation unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paper-session-v1:'||r.tenant_role::text||':'||r.session_id::text,0));
 select * into i from copy_trading_private.paper_copy_intents where tenant_role=r.tenant_role and intent_id=r.intent_id;
 if not found then raise exception 'paper intent unavailable' using errcode='42501'; end if;
 if new.market<>i.market or array_ndims(new.tick_sequences) is distinct from 1 or array_ndims(new.tick_digits) is distinct from 1
 or array_lower(new.tick_sequences,1) is distinct from 1 or array_lower(new.tick_digits,1) is distinct from 1
 or cardinality(new.tick_sequences) is distinct from i.duration_ticks or cardinality(new.tick_digits) is distinct from i.duration_ticks then
  raise exception 'incomplete or mismatched paper trace' using errcode='23514';
 end if;
 for n in 1..i.duration_ticks loop
  if new.tick_sequences[n] is distinct from r.opening_sequence+n or new.tick_digits[n] is null or new.tick_digits[n] not between 0 and 9 then
   raise exception 'invalid paper tick sequence or digit' using errcode='23514';
  end if;
 end loop;
 digit=new.tick_digits[i.duration_ticks];
 new.session_id=r.session_id;
 new.win=case i.contract_type
 when 'DIGITEVEN' then digit%2=0
 when 'DIGITODD' then digit%2=1
 when 'DIGITMATCH' then digit=i.barrier::integer
 when 'DIGITDIFF' then digit<>i.barrier::integer
 when 'DIGITOVER' then digit>i.barrier::integer
 when 'DIGITUNDER' then digit<i.barrier::integer end;
 new.profit_minor=case when new.win then r.hypothetical_payout_minor-r.stake_minor else -r.stake_minor end;
 return new;
end;
$$;
revoke all on function copy_trading_private.derive_paper_settlement() from public;
grant execute on function copy_trading_private.derive_paper_settlement() to copy_trading_store;
create trigger derive_paper_settlement before insert on copy_trading_private.paper_settlements
 for each row execute function copy_trading_private.derive_paper_settlement();
create or replace function copy_trading_private.reserve_paper_stake()
 returns trigger language plpgsql volatile security invoker set search_path=pg_catalog,copy_trading_private as $$
declare
 sess copy_trading_private.paper_sessions%rowtype;
 reserved bigint;
 open_count bigint;
 realized bigint;
begin
 if new.tenant_role<>session_user or current_setting('transaction_isolation')<>'read committed' then
  raise exception 'restricted paper reservation context required' using errcode='42501';
 end if;
 select * into sess from copy_trading_private.paper_sessions
 where tenant_role=new.tenant_role and session_id=new.session_id;
 if not found then raise exception 'paper session unavailable' using errcode='42501'; end if;
 -- Serialize reservation and settlement transactions on the same session.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paper-session-v1:'||sess.tenant_role::text||':'||sess.session_id::text,0));
 -- Also lock enrollment/settings so revocation and revision changes cannot
 -- race a new reservation. Volatile queries use fresh READ COMMITTED data.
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
 select coalesce(sum(r.stake_minor) filter(where p.intent_id is null),0),
 count(*) filter(where p.intent_id is null),coalesce(sum(p.profit_minor),0)
 into reserved,open_count,realized
 from copy_trading_private.paper_reservations r
 left join copy_trading_private.paper_settlements p on p.tenant_role=r.tenant_role and p.intent_id=r.intent_id
 where r.tenant_role=sess.tenant_role and r.session_id=sess.session_id;
 if new.stake_minor>sess.max_stake_minor or open_count>=sess.max_concurrent
 or realized>=sess.take_profit_minor or realized<=-sess.stop_loss_minor
 or greatest(0,-realized)+reserved+new.stake_minor>sess.stop_loss_minor
 or reserved+new.stake_minor>sess.initial_balance_minor+realized then
  raise exception 'paper risk capacity exceeded' using errcode='23514';
 end if;
 return new;
end;
$$;

commit;
