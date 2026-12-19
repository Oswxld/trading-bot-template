# Real-account copy trading

The real-account path uses separate opt-in consent, not an existing demo
session or pending token registration. The follower explicitly consents
for the authenticated real account and its saved settings revision.
Start/resume requires current pending credential storage and settings;
pause/stop records a revision-bound permission change. Editing settings
or revoking the credential invalidates the permission. A new enrollment
does not acquire the old record's consent.

Apply `sql/real-copy-consent.sql` after the existing credential and settings
migrations to a disposable database first. The migration is not applied in
production by this commit. The restricted site database role can read and
append only its own controls. The API is same-origin and verifies account
ownership with Deriv on each command.

Server flags are default off:
- `COPY_TRADING_REAL_ENROLLMENT_ENABLED=true`: allows real-account token
  registration after separately reviewing credential intake and abuse controls.
- `COPY_TRADING_REAL_CONTROLS=true`: allows real consent status and explicit
  permission commands.

Neither flag enables broker order execution. The real controls accurately
label the stored permission rather than an active trading engine. No
real or demo order is sent by this flow. Tests use only artificial account
responses and disposable SQL fixture roles.

A future broker execution adapter must atomically reserve risk against
the current authorization, re-check the account and exact settings, and
reconcile the actual contract. It must never treat this consent record
alone as permission to use an old or unrelated master purchase.

## Order reservation and receipts

The separate `sql/real-copy-orders.sql` migration adds append-only real
order reservations, verified broker receipts, and verified settlements.
A reservation requires the latest active real consent and its exact
settings revision. It rejects stale master purchases, duplicate master
contract/transaction IDs per follower, disallowed stake amounts and
excess exposure. It serializes reservations, consent controls and
settlements with the same tenant/account lock. The loss budget includes
unsettled stake exposure; an uncertain or unverified order continues
to occupy capacity. Changing the consent or replacing an enrollment
does not reset prior account exposure or results. The current risk
window is account-history based, with no reset functionality.

The internal store has fixed SQL allow-list statements and requires
a matching server-transport receipt and independent broker lookup.
It sizes from saved fixed, exact or multiplier settings, keeps encrypted
credentials server-only, and permits one reservation attempt per candidate
object. A successful reservation is not itself proof that money was spent;
only independently verified broker contract and transaction IDs form
a confirmed receipt. There is still no browser purchase route or
automatic broker dispatch in this slice.

## Private real follower broker adapter

The opt-in internal adapter supports USD direct digit and barrier-free Rise/Fall contracts and
checks the current real-account permission again after balance verification.
It reserves risk before a purchase can be attempted. It independently
verifies the follower contract and records the verified receipt and any
already available settlement. A failed, ambiguous or unconfirmed
reservation stays held; duplicate purchase attempts are not retried.
Candidate discovery is paginated; a shared configurable broker-app concurrency budget defaults to 32 per process. Stale master events are skipped. Known receipts are reconciled before later risk reservations; unknown purchases remain reserved. See COPY_DISPATCH_SCALE.md.
The adapter is gated by both `COPY_TRADING_REAL_CONTROLS` and
`COPY_TRADING_REAL_ORDER_DISPATCH`; both are server flags and default off.

The authenticated real master server transport calls this service. Reconciliation of unknown purchases still requires operator review before production use. No real account
has been contacted by tests; broker sockets and credentials are fixture-only.

## Manual Trader real master route

The first connected real-to-real execution path is Manual Trader, for
USD stake-basis digit contracts lasting one to ten ticks. The user clicks
a real master trade as usual. A dedicated same-origin route confirms
the configured real master with Deriv, binds its real account balance,
commits a distinct master operation claim, and sends the user's order.
The independently verified master receipt is sent only internally to
the follower adapter. Ordinary real traders remain on the existing
direct route after account verification; demo routing is unchanged.

Apply `sql/real-master-order-claims.sql` in addition to the real controls
and order migrations on a dedicated test database. The separate
`COPY_TRADING_REAL_MASTER_ENDPOINT` and
`COPY_TRADING_REAL_MASTER_TRANSPORT` flags default off. Both are needed
for the real master route. The browser sees only a derived presence
flag, no secret. Follower dispatch also requires the separate flags,
real account enrollment, current explicit consent, risk settings and
a verified follower balance.

End-to-end tests inject fake Deriv accounts, OTP sockets, token
envelopes and DB receipts; no actual funds or account credentials are
used. The additional connected engines are documented below. Entry tick,
price, payout and outcome on follower accounts can differ from master.
Unknown reservations remain held for further reconciliation; there is
no automatic order retry or browser fallback.


## Custom Trader and Bulk Trader integration

Both use the existing authenticated real master route when the real
server routing presence flag is enabled, and keep their established demo,
ordinary real-account, and Admin Test Kit behavior when not applicable.
Custom Trader retains its lane scheduling, recovery strategy, stop
controls and settlement observer. Each routed trade persists its own
operation UUID before submission; recovery orders are routed individually.
Bulk Trader uses the same verified route for Execute and quick digit and
over/under actions, retains its existing one-shot capacity and balance
checks, and applies the existing server-route wave limit (10 operations)
to either real or demo masters. Excess orders expire with the click.
Failed or ambiguous server responses do not trigger a direct browser
purchase or automatic retry.

The initial real transport remains limited to USD stake-basis digit
contracts lasting 1–10 ticks. Other engines and ongoing reconciliation
of unresolved follower contracts are not yet complete. Broker requests
in automated tests use fixtures only. All real execution flags remain
default off; no production deployment or live purchase is part of these
changes.

## Analysis Auto Trader (sequential, concurrent and bulk)

Both Matches/Differs and Over/Under engines, including selected digit-family
recovery contracts, use their existing broker quote selection and fresh
dispatch tick checks. With the existing master flags **and**
`COPY_TRADING_ANALYSIS_MASTER_QUOTES=true`, the verified master route
claims a unique operation then obtains its own quote on the authenticated
master socket. The server requires the same ask, payout, contract terms,
spot and spot epoch as the selected browser signal; no foreign proposal
ID is used. The original quote may be at most four seconds old and the
dispatch tick at most two seconds old at purchase. The broker's matching
quote must be received before buying; no await occurs between verifying
that quote and sending the purchase. Unknown outcomes are not replayed.
A definitively stale quote is skipped with no browser fallback.

Master execution supports sequential and concurrent single-contract
scheduling, plus same-tick and continuous bulk batches of one-tick digit
contracts priced at the exact requested stake. Recovery and variable stake
sizing retain their existing sequential restrictions. The master route
limits in-flight quote requests to 10 per run: continuous batches can
dispatch additional waves on fresh ticks; same-tick batches above 10
effective requested trades must select Continuous mode or reduce size.
Actual confirmations remain subject to available balance, session limits,
existing concurrency limits, fresh quotes, and broker capacity.

The shared browser budget reserves three master-side trading requests per
server dispatch (proposal, buy, and independent master verification)
in addition to the browser's selected proposal. Reservation is synchronous,
never queues a stale signal, and conservatively retains the allowance
until the rolling window expires. Each operation is persisted and sent
once; the exact dispatch tick is rechecked before the HTTP call. An
in-flight server order may complete after Stop, but unsent orders cannot
start afterwards. Ordinary accounts and isolated Admin Test Kit retain
their existing modes and limits.
Recurring Demo copying is supported through separate explicit Demo controls and dispatch flags.
The quote route does not add or use a new paper trading system.
Latency may cause signals to expire before the server gets its quote;
actual broker latency/quote completeness and recurring copy execution
still require a controlled demo-account verification.

## Shared Blockly execution (Bot Builder, Quick Strategies, Trading Bots)

These entry points all use the same Blockly purchase engine. With the existing
demo/real master routing flags, a genuine account's mode is verified against
the OAuth account list, then its role is resolved using the shared server
route. Verified ordinary accounts continue using their existing direct or
proposal purchase/recovery logic. Admin Test Kit never resolves a live route.

Eligible master strategies use a single server purchase operation with the
original direct stake-based options contract (six digit types plus CALL/PUT, 1–10 ticks).
Real orders retain the existing USD restriction. Quote/payout-based strategies use the quote-specific route described below.
Other contract families and orders with additional unsupported terms are
blocked before purchase instead of silently changing contract economics or
bypassing copy execution. Existing within-strategy stake and risk limits
continue to apply. The master path reserves two master-account requests and
does not enter Blockly's automatic buy/recovery retry loop.

The server receipt supplies actual numeric contract and transaction IDs to
the usual Bot Builder reporting pipeline. A browser-account pending record
survives Stop and reload; matching authenticated account status reads recover
fast settlements missed while the master server response was pending. Only a
matching broker closure with finite consistent realized amounts clears the
pending record; a restarted run with a known receipt can reconcile it
read-only, then requires another Run click. Unconfirmed orders without a
receipt remain blocked for manual statement reconciliation (no automated
reset). Status reads may be repeated, not purchases. The browser marker
is not a global cross-device lock; the server operation-claim ledger
remains the durable same-operation deduplication mechanism.

Real broker copy connectivity remains unverified. Other master contract
families still require their own exact execution adapters. Nothing here enables a production feature flag or
deploys the branch.

## Barrier-free Rise/Fall extension

The shared browser/server order path, trusted receipt correlation, actual
demo pilot follower adapter, real follower reservation and independent
broker status lookup now also accept standard CALL and PUT, retaining the
original direction, market, currency and 1–10 tick duration. These types do
not accept a user-specified barrier; a returned broker-derived entry spot
is not a requested barrier. Existing digit barrier checks, stake sizing,
risk reservations, explicit consent and single-operation rules are unchanged.
This includes ordinary direct-eligible Rise/Fall bots loaded through the
shared Blockly engine, and the existing Manual Trader Rise/Fall actions.

**Migration prerequisite:** on a test database, apply
`sql/real-copy-rise-fall.sql` after `sql/real-copy-orders.sql` and before
enabling this branch's real master execution. It replaces only the two
contract term constraints. Existing orders, RLS policies, risk and consent
triggers, uniqueness constraints, and receipt records remain intact. The
CI workflow applies the migration and tests exact CALL/PUT terms, rejected
barriers, tenant isolation and unchanged open exposure limits. It has not
been applied to any production database. No new paper execution was added.

Other non-digit contract families and durations outside 1–10 ticks are
still not supported on the master route. Quote-dependent Blockly strategies
and payout-basis orders use the subsequent quote adapter below. Broker connectivity has not been tested with live
accounts. Demo retains its intentionally limited one-copy pilot.

## Shared Blockly quote-dependent and payout-basis execution

Bot Builder, Quick Strategies and Trading Bots now retain the exact selected
broker proposal's ask, payout, original terms, observation time, account and
socket. Supported stake or payout strategies may route the six digit
contract types and standard barrier-free CALL/PUT, lasting 1–10 ticks,
through the shared quote route. The existing
`COPY_TRADING_ANALYSIS_MASTER_QUOTES=true` gate covers this route too (with
the demo pilot enabled for demo master quotes). Ordinary accounts and the
Admin Test Kit still use their pre-existing proposal-ID buy logic.

The strategy-selected proposal is frozen before the asynchronous master
role lookup. Immediately before dispatch, the original quote and same
market tick must still be current. The authenticated server obtains a new
proposal of the exact original basis, requested stake or payout, contract
parameters, ask/payout, and dispatch tick. For payout basis the request uses
the original requested payout, not a stake-sized substitute; only after
the quote is verified is its actual ask recorded as the master stake for
follower sizing and broker receipt accounting. The quote's authorized spend
must be exactly representable in the existing two-decimal stake ledger.

The browser reserves three master-side trading frames, and there is exactly
one server-owned purchase attempt. A changed tick, stale quote, unsupported
term, missing proposal echo, or mismatched economics never falls back to
an unquoted trade. An exact server-confirmed no-purchase result can clear
the matching pending marker; an ambiguous purchase keeps it blocked.
For now a stale quote stops the master bot rather than transparently
re-evaluating and restarting the strategy. Quotes may be at most four
seconds old and dispatch ticks at most two seconds old. Broker/role lookup
latency can therefore stop an otherwise valid run; this has not been
tested against actual Deriv accounts. No new schema migration or paper
execution is introduced here; earlier required migrations still apply.

## Signal Trader and Matches Hunter
Signal Trader uses the existing guarded quote adapter, independently verifies the selected USD account kind before accepting a new entry, and preserves its original broker-release gate (disabled). Matches Hunter's sole local-first Engine B now uses the same designated-master role and direct server purchase endpoints for each of its three separate one-tick Matches contracts. Its optional direct entry evidence is accepted only for USD one-tick DIGITMATCH on standard/fast Volatility symbols; server time must remain within the source tick window immediately before dispatch after a unique operation claim. A fresh tick does not guarantee actual broker entry timing. Both endpoints return a sanitized actual payout when present in the correlated broker acknowledgement, without changing the default receipt shape consumed by prior engines. The Match Hunter engine persists all three operation IDs before sending, reserves six master-side request slots and never retries unknown results or falls back to the browser socket. Entirely unsent waves can skip; a partial or unknown wave stops. Broker-purchased contracts and follower risk/consent/verification use existing infrastructure. Live broker connectivity and server latency remain unverified.
