# Phase 2 — broker Bulk Purchase transport (inactive until provisioned)

The selected provider is `bulk`. Its registered site and master are verified
against the restricted Dwellio login and broker session before the existing
server-owned master routes are used. The old per-follower purchase provider,
demo pilot and paper pipeline are not fallbacks. Existing trader routes,
quotes and fresh-entry checks are retained.

The dispatcher reuses the append-only real/demo risk, consent, revision,
duplicate-order and credential-vault stores. It groups eligible followers by
currency and resolved stake (fixed, exact or multiplier) for the verified
master contract. Identical terms are sent in groups of up to 100 accounts,
separately by mode. There is no application-level total follower-count cap.
Each account has its own PAT, reservation and current consent check; Deriv
checks each account's PAT, ownership, mode and available funds at purchase.
The dispatcher does not send a separate balance request for each follower
before the batch. It independently looks up and persists each correlated
contract receipt. The server does not trust HTTP 200 as per-account success.
Ambiguous, missing, invalid or failed results are unresolved, not retried.
Independent contract lookup happens after the fresh batches are submitted.

The documented REST endpoint is a Beta:
https://developers.deriv.com/docs/trading/bulk-purchase/
No authenticated REST purchase or real-money test has been performed.
Mock tests verify grouping 205 accounts into 100/100/5 for each mode; this
is not a throughput benchmark, availability guarantee, or proof of the
same tick or price across accounts. Existing 20-second master freshness
and 15-second reservation windows remain, along with existing broker risk
limits and server request deadlines. USD-only real master routing and
supported tick-contract restrictions remain as before. Independent receipt
lookups, database calls and reconciliation still take time. No reservation
is replayed on lost confirmation. An unresolved reservation can require
operator reconciliation; the batch request is never retried automatically.

The new server flags default off: COPY_TRADING_BULK_DEMO_ENABLED and
COPY_TRADING_BULK_REAL_ENABLED. Both additionally require the verified site,
managed broadcast controls, existing mode-specific master route flags,
copy controls and dispatch flags for actual follower dispatch. Mode-specific
role discovery is read-only. Do not enable either mode or provision live
tokens during testing. No production deployment is included here.

Phase 3 (see DWELLIO_BULK_PHASE3.md): authenticated master registration and role/relationship management,
selected-master follower enrollment with explicit consent and stake settings,
start/pause/stop and dashboards; per-site restricted database login and
secrets; genuine demo-to-demo validation and capacity measurements. Phase 2
did not expose these management workflows to users. No new SQL migration
is necessary for the transport. All current Dwellio sites remain disabled.
