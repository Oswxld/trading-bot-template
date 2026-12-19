# Phase 6A — paper-only planning foundation

The pure planner accepts a broker-lookup result and an explicitly supplied
hypothetical contract description. It supports only demo-to-demo digit
options with stake basis and 1–10 ticks as an initial implementation subset,
not a claim about available Deriv contracts. It calculates fixed, exact
and multiplier stakes using scaled integers, rounding multiplier results
down to two decimal places. Stakes above the follower cap are skipped.
Cross-currency copying, real accounts and unsupported terms are rejected.

The output is an inert paper intent, not a broker request. It does not
authorize execution, reserve risk, access credentials, prove website origin
or verify complete contract terms. A stable intent identifier excludes
settings revision and replacement enrollment so neither change creates a
new duplicate identity. Durable uniqueness and transactional reservations
are still required before any dispatch.

Next: persist paper intents with tenant isolation, explicit state transitions
and unique event identity. Then connect a trusted internal server purchase
source, verify full contract terms, and implement risk reservations and
reconciliation before considering demo orders. Browser hints alone are
insufficient. Broker capabilities, credential scope, legal requirements,
user consent and production configuration remain outstanding. No live
orders or public intake are enabled by this phase.

## Phase 6B.1 — durable paper intent ledger

Apply paper-copy-intents.sql after copy-settings.sql in a reviewed
database. This is an append-only paper ledger, not a dispatchable order
queue. Its state and safety flags cannot authorize trading. A natural
unique key for each tenant/master contract/follower and a second key for
the master buy transaction prevent duplicates even if the caller supplies
a different intent hash, settings revision or replacement enrollment.
The write trigger checks the exact pending demo enrollment, account,
master, currency and current saved settings revision, locking both
parent rows during insertion. It rechecks sizing limits and a short
freshness window. Recorded contract terms remain hypothetical.

Rows remain available to the restricted website backend for audit after
revocation; they contain no credential, secret or broker order response.
There is no browser-facing ledger API, claim operation, execution state
transition, or risk reservation yet. Retention rules and verified
server-origin events are required before further integration.

Phase 6B.2 connects the pure planner to a fixed append-only SQL statement. The tenant identity is derived from the configured restricted database role; a caller cannot select a different site ID. Successful inserts return an inert receipt only, conflicts return duplicate (no retry), and uncertain writes are reported as unknown. The service is internal and is not called by any browser listener or live trading engine. SQL integration uses disposable fixtures only.

## Phase 6C.1 — server transport correlation boundary

A server-owned authenticated master transport must observe the exact
outbound direct purchase and its correlated inbound broker response on
the same connection. The correlator is connection-local, bounded, expires
pending entries, consumes each request at most once, rejects reused
request IDs, and closes on identity/transport teardown. Only configured
demo master sessions and the initial stake-basis digit subset are accepted.
The result is a correlation receipt for the next read-only broker
verification step, not execution authority. It contains no token.

The current website purchase transports are browser-owned. They cannot
prove server origin merely by sending their request and response to an API.
Do not connect this correlator to browser-supplied messages or expose
recordSent/acceptReceived as HTTP endpoints. There is no server purchase
transport migration in this phase. Tests inject artificial transport
observations only; live and paper ledger flags remain false. Future
integration must verify the authenticated transport identity and correlate
the broker contract independently, then select pending followers from
tenant-scoped server storage. Real trading, proposal-ID purchases and
non-digit contracts are not included in this initial correlation subset.

## Phase 6C.2A — server-only follower selection

The internal metadata-only query selects pending demo enrollments with
saved settings for the configured demo master, matching currency and tenant.
It excludes both configured master accounts and never retrieves credentials.
A fresh broker-lookup result is required as input; this is not independent
proof of its authenticity, origin or full contract terms. The routing result
is only a candidate snapshot, not active consent or a trade reservation.
The initial paper batch limit is 100 candidates. More than 100 causes an
explicit failure instead of silently dropping followers. This provisional
limit is not intended as a production follower cap. Later phases must
support bounded paging, event-time eligibility, and revalidate consent,
revisions and risk atomically. Nothing calls this from the browser or
submits a purchase. The next phase composes correlation and read-only
broker verification with this selection and the paper ledger.

## Phase 6C.2B — compose internal paper pipeline

A connection-local service now owns the correlator, independently reads the
master's broker contract, selects current follower snapshots, and appends
paper intents. Only the future authenticated server transport may invoke
its callbacks. A copied JSON receipt cannot enter this service directly.
Only one batch per connection is processed concurrently in this initial
implementation. Busy events are explicitly skipped, not queued or retried.
Each follower write is independently checked against the current database
record; a failed write has an unknown outcome and is not retried. Closing
the connection prevents further writes after the current in-flight operation.
The service exposes counts only, not follower identities or credentials.

This is an internal paper-only service tested using artificial transport
messages, mocked broker responses and storage. It is not attached to the
current browser-owned trading transport. The existing browser listener
does not invoke it. Full contract evidence, actual transport migration,
event-time activation, bounded high-volume processing and aggregate risk
reservations are still outstanding. Neither real nor demo orders are sent.

## Phase 6D.1 — deterministic paper execution lifecycle

A pure reducer converts an inert recorded intent into a simulated open
contract only with a separately supplied hypothetical quote, explicit paper
activation, a matching account/session and settings revision, and available
risk capacity. It never sends a broker order. Every input amount is an
integer in hundredths of the account currency. The simulation reserves the
full stake, prevents duplicate intents for the session, and refuses a new
contract if existing exposure plus the stake would exceed the remaining
loss budget or simulated cash balance. Profit target, concurrency and
per-trade cap are enforced. The user-provided quote is hypothetical and not
a verified Deriv payout.

The simulated contract counts distinct increasing tick sequence numbers
after its opening tick. Settlement evaluates the last digit on the
specified duration tick and uses only the quoted hypothetical payout.
Missing tick sequence numbers invalidate the simulated outcome; the stake
remains reserved until explicit reconciliation in a future phase. Do not
treat this as a replica of broker entry/settlement timing. Results are
always labeled simulated. No random outcomes or inferred live payouts.

State is in-memory and immutable, not a durable reservation system.
A future persisted implementation must serialize changes by follower
account, reconcile unknown operations and ensure risk reservations survive
restarts. This phase has no production wiring, live order adapter,
credential access or actual financial execution.

## Phase 6D.2A — durable simulated session and reservation schema

The reviewable schema stores an immutable demo-only paper session and
append-only stake reservations. A session inherits its account, currency,
and limits from the exact pending enrollment and saved settings revision.
A reservation references a recorded intent, inherits its stake, and
requires an explicitly hypothetical payout and opening tick sequence.
The reservation trigger serializes writers by locking the enrollment
row, then checks the current settings revision and sums existing reserved
stakes under READ COMMITTED isolation. No balance, concurrency or loss
budget may be exceeded. Higher isolation levels are rejected for these
writes rather than relying on an older snapshot. Duplicate intent keys
are unique per tenant. No updates or deletes are granted.

This first storage slice intentionally permits only one paper session
per tenant/account, with no release, settlement, reset or rollover yet.
It cannot authorize a broker purchase. Revocation or settings changes
block new reservations; historical reservations remain visible to the
restricted tenant backend. Phase 6D.2B must implement a tested
settlement/reconciliation transition and a server adapter, including
concurrent-writer tests. Neither this schema nor the paper reducer is
connected to live accounts or a deployed database.

## Phase 6D.2B.1 — append-only simulated settlement

Apply paper-settlements.sql after paper-execution-state.sql. A settlement
references one reservation and accepts only an explicitly supplied complete
hypothetical tick trace for its market: exactly the expected number of
ticks, consecutive sequence numbers starting immediately after opening,
and digits in 0–9. The database derives win/loss and profit from the
stored terms and hypothetical payout. Duplicate settlements cannot change
an outcome. Invalid or incomplete traces are rejected and the reservation
remains held; no missing ticks are invented. Settling an existing paper
reservation remains possible after enrollment revocation.

Reservations and settlements acquire the same transaction-scoped advisory
lock keyed by tenant/session. Under READ COMMITTED, the reservation guard
uses unsettled stake exposure, realized simulated P/L, available simulated
cash and session profit/loss targets. Settlement releases capacity by
append-only evidence, not by deleting or altering the reservation.
The one-session restriction still applies. Tick inputs are hypothetical
and not authenticated broker data. There is no live order route, API or
automatic market feed. Concurrent-writer verification and a restricted
server adapter are the next small slice; this migration is not applied
to production.

Phase 6D.2B.2 adds internal fixed-query session, reservation and settlement adapters with explicit simulated-only inputs and restricted role checks for all three tables. An uncertain write is never automatically retried. The disposable PostgreSQL integration races two independent connections for one concurrency slot, then verifies release and settlement after revocation. The race is a targeted concurrency test, not proof of every interleaving. There is still no automatic feed, real trading adapter, session rollover or public endpoint.

## Phase 6D.3A — broker-compatible batch planning

Reviewed Deriv's official Bulk Purchase documentation on 2026-12-17:
https://developers.deriv.com/docs/trading/bulk-purchase/
The beta REST endpoint supports up to 100 accounts per request with
identical contract parameters. Authentication is per-account trade-scoped
PAT plus the application ID header. Outcomes are per account, so HTTP
success alone cannot be treated as a successful purchase for everyone.
The complete versioned request/response schema has not yet been retrieved;
this phase deliberately does not construct or send an HTTP purchase body.

The pure planner partitions recorded paper intents for a single master
event into homogeneous stake/currency/contract groups, then chunks each
group at 100 accounts. Different follower stakes must never be combined
into a single broker request. It rejects duplicate accounts or intent IDs,
mixed master events, unsupported terms and non-demo inputs. Outputs are
internal metadata only, not authorization, credentials or broker requests.
All paper safety flags remain unchanged. This removes the 100-account
restriction at the batching layer only; the existing candidate selection
and connection pipeline still need high-volume processing improvements.
Before actual broker dispatch, pin the complete official schema, implement
per-account response reconciliation, establish fresh consent and durable
live risk reservations, and verify the server-owned purchase source.

## Phase 6D.3B.1 — pinned bulk purchase response contract

Retrieved the official Deriv schema repository release
production_v20261209_0 (tree 2d5575ca70b24a0c2e4d00881362e8bf16c94434).
Request schema blob d31e39da6aaae60479925d576d0397166e42989c:
https://github.com/deriv-com/deriv-api-schemas/blob/production_v20261209_0/schemas/bulk_purchase_request.schema.json
Response schema blob e4ae2d88f0732ef93b1888f6093be693a0903ada:
https://github.com/deriv-com/deriv-api-schemas/blob/production_v20261209_0/schemas/bulk_purchase_response.schema.json

The request requires contract_parameters and accounts, with account_id
and token per account. Duplicate pairs cause repeated purchases. Contract
parameters are opaque in this schema, so exact broker parameter semantics
still need verification. The successful HTTP response is data.transactions
and meta, with success rows containing account_id, contract_id, buy_price
and transaction_id, or per-account error rows.

The new pure fixture response inspector correlates outcomes by account
rather than position. It strips raw error messages and unexpected fields,
rejects ambiguous envelopes, and marks missing, duplicate, malformed,
price-mismatched or unsafe identifiers as unknown. Non-200 responses
are unknown, not automatically safe to retry. Duplicate contract or
transaction IDs across members invalidate the response. Every output is
explicitly fixture-only and executionAuthorized=false. An apparent
success is not independent evidence of a purchase or settlement.
No HTTP request builder, PAT retrieval, live network call, persisted
live order state or real/demo purchase is enabled here. Before dispatch,
server-origin evidence, consent, broker parameters, durable risk
reservation and reconciliation of uncertain outcomes remain required.

## Phase 6D.3B.2 — offline bulk request fixture preparation

The pinned REST schema requires the two headers, contract_parameters and
an accounts array of token/account_id pairs. The official endpoint is
POST /trading/v1/options/contracts/bulk-purchase/demo (or /real); this
fixture builder does not return a sendable URL. It takes only inert
paper batches, reconstructs and validates every member through the
batch planner, enforces the broker's 64-character account ID bound,
and generates fresh fixture-only placeholder tokens and app ID.
It never accepts or reads a real credential. It maps normalized digit
terms into a candidate contract_parameters object using the new
WebSocket buy parameter naming (underlying_symbol). The REST schema
treats contract_parameters as opaque and does not confirm this mapping.
This is a schema-shaped offline test request, not a validated live
purchase request. A mock response round-trip verifies account correlation
and partial failures. No actual broker transport is implemented.

## Phase 7A.1 — persistent follower activation controls

Apply paper-session-controls.sql after paper-settlements.sql. A newly
created simulated session is inactive until an explicit start command.
The append-only control log supports start, pause, resume and terminal
stop. Each transition requires the exact next revision; stale commands
cannot override newer controls. Start and resume require the pending
demo enrollment and current saved settings. Pause and stop can still
be recorded after revocation. Existing settlements remain possible.

Controls and reservations share the existing tenant/session transaction
lock. A new reservation requires an active latest control, an intent
created and purchased after that activation, and a fresh purchase
timestamp. Because broker timestamps have second precision, events in
the same second as activation may be conservatively rejected. Old
intents cannot be replayed after resume. The internal fixed-query
adapter validates identity and receipts, with no automatic retry.
CI extends the existing independent-connection race to test pause,
resume, stale-intent rejection, and settlement after stop/revocation.

These controls apply only to the hypothetical paper lifecycle. They are
not yet wired to the dashboard or the master broadcast switch. Terminal
stop has no session reset yet; a future controlled rollover must
preserve unsettled exposure. No live authorization flag is changed.

## Phase 7A.2 — persistent master broadcast controls

Apply paper-master-broadcast.sql after paper-session-controls.sql.
Each website database identity and demo master has an append-only
broadcast revision history. Default is inactive. Start, pause, resume
and stop are checked against the latest revision. Start after stop is
permitted for the master without resetting any follower state or
risk budget. The internal adapter verifies the configured demo master
through the existing read-only broker role check on every command.

The reservation trigger acquires a shared transaction lock for that
tenant/master; broadcast changes acquire the corresponding exclusive
lock. This serializes a global pause against new simulated reservations
without serializing reservations across separate follower sessions.
Both the follower and master must be active. A reservation must
reference an intent created and purchased after the latest master
activation. Old intents cannot be replayed after resume. Already
reserved paper contracts can settle regardless of the broadcast state.
Pause affects new simulated reservations only, not recording inert
paper intents or the master's own trades. This is not an actual broker
kill switch. The database relies on its restricted backend to bind
the master control to the configured demo master.

CI adds default-off, global pause, stale-intent and resume scenarios
to the existing disposable PostgreSQL integration. Dashboard buttons,
read-only status endpoints and actual trusted server trade transport
remain unwired. No production schema or broker account is modified.

## Phase 7A.3A — master dashboard controls

The existing master controls now use a same-origin, bearer-authenticated
paper-broadcast endpoint, gated by COPY_TRADING_PAPER_CONTROLS=true on
the server (default disabled). Status reads and revision-bound commands
verify the configured demo master with the broker. Read status explicitly
before enabling buttons; no automatic polling, optimistic updates or
automatic retry. Errors clear status and require a fresh read. Real master
buttons remain disabled. The endpoint never dispatches trades. Follower
controls, reports and actual server transport integration are separate.
The database migrations and server flag are not applied to production.

## Phase 7A.3B — follower dashboard controls

The existing follower dashboard can explicitly read a pending demo
enrollment's paper session and saved settings revision, create a
hypothetical starting balance/session, and issue revision-bound start,
pause, resume and stop commands. Every request verifies broker ownership
and the configured master binding before storage. The balance is user
entered and is not the broker account balance. Creation leaves the
session inactive until explicit start. No new token collection, polling,
optimistic updates or automatic retries. The same default-off
COPY_TRADING_PAPER_CONTROLS server flag applies. Settings changes
invalidate start/resume, and stop remains terminal. A fresh status
read is required after an uncertain outcome. Existing one-session-per-
account restriction means replacement enrollment cannot create a new
session until rollover is implemented. Only pending enrollments with
saved settings can access the dashboard controls. The paper pipeline
still lacks automatic market feed / server-owned purchase transport.
No actual broker execution or production deployment is enabled.

## Phase 7B.1 — read-only broker contract reconciliation

The official production_v20261209_0 proposal_open_contract request and
response schemas were checked (blobs 32e55144ac4eed306812a682ed3ae55b36841f4a
and 063cb50e7de960540b724c309fc53609d68f8d34). The request is authenticated
and requires trade scope; buy_price, profit and sell_price in the response
are decimal strings. A contract's buy and sell transaction IDs are separate.

The internal reconciliation helper checks a known contract reference on
the follower's freshly verified demo account via the existing restricted
OTP and one-shot WebSocket status reader. It checks exact account mode,
currency, contract and buy transaction IDs, price, market, digit contract
type, barrier and purchase timestamp window. It distinguishes an open
contract from a sold one; only consistent sold/won/lost responses with
a distinct sell transaction ID and matching sale-price arithmetic yield
a terminal P/L receipt. Cancelled, ambiguous or missing evidence is
reconciliation-required, never a retry or release instruction.

This is a read-only integration component, tested with mocked broker
connections. It does not obtain a stored PAT, issue purchases, accept
browser calls, authenticate website origin, or persist live settlements.
A supplied reference is not evidence of authorization. The main blocker
for actual copy execution remains a trusted server-owned purchase
transport, rather than the existing browser-owned engine. Live consent
and atomic reservations must be separate from the paper schema.

## Phase 7B.2A — private server-owned demo master purchase transport

The pinned Deriv buy request/response blobs are
5363f5c1fceb61c7fe09c5feab0b380278c9995c and
334d814b1278dffa5012f405396533e82a826b9f. The documented buy receipt
does not contain currency; correlation now uses the exact echoed
request and the independently verified contract currency, rejecting
any conflicting optional currency. This fixes a previous fixture-only
assumption that could have discarded valid responses.

The new internal one-shot transport establishes its own authenticated
demo master connection, reads balance to bind loginid/currency, and
prepares only supported stake-basis digit orders. It requires an
explicit server feature flag and a trusted durable order-claim
dependency, which must atomically claim the operation before send.
The claim is bound to the operation ID and canonical request hash.
It sends at most one buy per invocation, never retries, never exposes
the socket, and treats missing or mismatched replies as unknown.
A correctly correlated response can enter the existing independent
broker verification and paper follower pipeline. Copy execution
remains unauthorized; no follower orders are sent.

The durable claim store is NOT implemented in this slice. There is
no production caller, browser endpoint, or integration with Manual
Trader or the bot engines yet. The injected claim in tests is a fixture,
not a cross-process idempotency guarantee. Do not supply an in-memory
claim in production or enable the flag before the next durable claim
and engine migration phases. Actual broker connectivity is untested.

## Phase 7B.2B — durable demo master operation claims

Append-only tenant-scoped operation IDs are claimed before a buy. The restricted adapter permits only the exact insert; conflict returns not_claimed, and uncertain writes are never retried. Claims survive restarts and cannot be deleted by the runtime role. This protects reuse of the same operation ID, not different IDs representing the same user action. No automatic release, live migration, production caller or engine wiring. The configured master binding is enforced in the internal adapter, not by the database itself. A claim is not proof of purchase or consent. Apply the new schema after paper-master-broadcast.sql before using the updated execution adapter.

## Phase 7B.2C.1 — private Manual Trader bridge

Normalize the existing direct digit payload and preserve the durable operation ID. Bind requested currency to the verified account. Compose the persistent claim adapter with the private transport. No UI routing changes, browser endpoint, actual purchases or production deployment. Unsupported contract families and simulated admin sessions remain outside this bridge. Next: authenticated endpoint and explicit routing without fallback, subject to verification.

## Phase 7B.2C.2 — authenticated Manual Trader demo endpoint

The same-origin POST endpoint at /api/copy-trading/manual-master-order
requires both COPY_TRADING_MANUAL_MASTER_ENDPOINT=true and
COPY_TRADING_MASTER_DEMO_TRANSPORT=true (both default off), a fresh
bearer session, the configured demo master, a UUID operation ID and
the exact supported digit-order payload. The existing private transport
verifies broker ownership/currency and commits the tenant-scoped claim
before sending. The endpoint never accepts browser broker receipts and
returns only a sanitized correlated receipt or an unconfirmed result.
Uncertain outcomes and repeated operation IDs must never trigger a
browser fallback or an automatic retry. A correlated broker response is
not settlement; independent broker verification status is explicit.
Different operation IDs are not deduplicated by the claim store.

Mocked endpoint tests exercise authorization, input rejection, exact
response shape, repeat operation IDs and lost replies. The endpoint
does not route existing UI purchases, accept real or admin-simulated
accounts, authorize live copy execution, or dispatch follower orders.
No production flags, database migrations or deployments are changed.

## Phase 7B.2C.3 — Manual Trader frontend routing

The build derives a public routing-presence Boolean from the two server
flags (even a partial configuration opts into route checks). No account
IDs, database configuration or secrets are compiled into the frontend.
When opted in, the existing Manual Trader checks the fresh broker role
before each genuine demo purchase. Only a verified demo follower can use
the ordinary socket buy in that mode. The configured demo master requires
both server flags and a valid server route; a stopped or misconfigured
route, unsupported order, identity change or uncertain response never
downgrades it to a browser purchase. Rise/Fall and digit durations above
10 are not supported on the server route. Real, Admin Test Kit and
default-off builds retain their existing purchase path. Rebuild whenever
changing the server flags; this build-time feature is a migration switch,
not a broker-level restriction preventing other trading tools.

The existing account lock is acquired before route verification, and the
same durable local record UUID is committed to local storage before the
single endpoint call. The response must match the requested account,
operation, price and currency; the existing observer independently
monitors settlement. HTTP failures, lost replies and ambiguous receipts
are marked unconfirmed and block further local purchases. No automatic
purchase retry or browser fallback. Claims deduplicate operation IDs,
not distinct IDs across tabs, and existing local records/locks are not
a cross-device execution lock. No real/follower orders or production
deployment. Mocked role, browser route and manual execution regression
tests plus the existing security workflow cover this slice.

## Phase 7B.2D — Custom Trader routing

Custom Trader uses the same opt-in Boolean and verified demo purchase
route for each initial, alternating or recovery order. The existing
account lock, local balance reservations, sequential and bounded
concurrent lanes, stop conditions, and settlement observer remain in
place. Each server order gets a separate UUID stored with its existing
session record before the endpoint call. A verified receipt enters the
existing open/settlement reporting path. Stop prevents new orders but
an already-dispatched server order can still be acknowledged when the
same authenticated account remains selected. A failed route or an
ambiguous server receipt never falls back to the browser or retries.
Genuine demo followers retain direct purchases; real, admin simulation
and default-off builds are unchanged. Unsupported server terms stop
the run without a purchase. Existing sessionStorage records are
tab-local; persistent server claims deduplicate UUIDs, not different
UUIDs across tabs. Concurrent lanes remain bounded by their existing
local run limits; this is not a server-wide concurrency or rate limiter.
Mocked regression tests exercise recovery, concurrent slots, route
failure, lost receipts, and stop versus identity changes. No actual
orders or production flags, migrations, or deployment are performed.

## Phase 7B.2E — standalone Bulk Trader routing

Every explicit Bulk Trader click, including quick digit and Over/Under
buttons, uses the common begin function. When the migration flags opt
genuine demo accounts into route discovery, that function verifies the
broker role before any buy. Only the verified demo follower retains
browser direct buys; the demo master requires the guarded server route.
Each master operation is prepared with a unique UUID, persisted in the
existing tab-local report before its single HTTP purchase, and settled
using the existing authenticated account stream and reconciliation.
The server independently verifies ownership and claims every operation.
Any uncertain receipt stops new buys, never falls back or retries, and
an unresolved server row blocks another batch even after flags change.
Existing nonserver demo historical-row behavior is retained.

For this demo-only one-shot transport, the initial per-click server wave
is capped at 10 (one authenticated broker connection per order); existing
local open-slot, account balance and browser budget checks may reduce it
further. The full requested count is still reported, with excess skipped
and never queued. This is a temporary server route bound, not a global
broker limiter or a same-tick guarantee. Normal standalone Bulk Trader
keeps its existing 50-order click limit and behavior. The shared scheduler
defaults to its prior 2000-operation ceiling for other consumers. Real and
admin simulation routes remain unchanged. Rise/Fall is unsupported on the
guarded demo digit endpoint. No actual orders or production configuration
or deployments are performed.

## Phase 7B.2F.1 — Analysis Auto Trader migration guard

The analysis engines for Matches/Differs and Over/Under buy specific
fresh, stake-bounded proposals (including recovery and synchronized
batch execution). The direct digit-order server endpoint cannot preserve
that exact quote or dispatch tick. In an opted-in build, both engines now
verify the genuine demo account's copy role before arming. A verified
master is deliberately blocked pending quote-backed server routing; a
failed or ambiguous route is also blocked, never redirected to an
unobserved direct buy. Verified demo followers retain their existing
proposal-based route, with its original session checked on each purchase.
Real accounts, admin simulations, and default-off builds are unchanged.
Read-only quote scans and existing settlement observation remain separate.
This is a temporary guard, not completed Analysis Auto Trader master
execution, and not a broker-level restriction. No deployment or real
orders are performed.
