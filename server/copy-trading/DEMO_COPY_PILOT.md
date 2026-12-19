# Actual Deriv demo copy pilot

This is a separate broker-backed path, not a paper execution session. A
verified demo master order can trigger one genuine demo follower purchase
of the same digit contract, market, barrier and duration. The follower uses
its own stake in USD. The actual entry tick, payout and outcome may differ
from the master's because the buys occur on separate connections.

## Before enabling

Use only a dedicated test deployment/database and two operator-owned demo
accounts (or a follower who explicitly authorizes this real Deriv demo
purchase). Do not activate a PAT collected under paper-only consent.
Do not configure real accounts or paste tokens into chat or commit them.

Alongside the existing demo master transport, database claim schema,
restricted DB login and same-origin configuration, set these server-only
environment variables:

- COPY_TRADING_MANUAL_MASTER_ENDPOINT=true
- COPY_TRADING_MASTER_DEMO_TRANSPORT=true
- COPY_TRADING_DEMO_PILOT_ENABLED=true
- COPY_TRADING_DEMO_PILOT_RUN_ID: a fresh random UUID for this single test
- COPY_TRADING_DEMO_PILOT_FOLLOWER_ACCOUNT: the second demo account ID
- COPY_TRADING_DEMO_PILOT_FOLLOWER_PAT: its trade-scoped PAT
- COPY_TRADING_PAT_APP_ID: the PAT application ID
- COPY_TRADING_DEMO_PILOT_STAKE_MINOR: integer cents, 1–100; choose a supported broker stake

The pilot is USD-only and one follower buy attempt per run ID. The
existing durable master claim ledger reserves the attempt with a separate,
domain-separated UUID before the follower send. It intentionally consumes
the attempt even if the send or outcome is uncertain. Generate a new run
ID only after checking the previous result and explicitly authorizing a
new test. No new SQL migration is necessary. Set the pilot flag off to
disable; no previously dispatched purchase is canceled.

## Test

Sign in as the designated demo master and place a supported digit trade in
Manual Trader. The existing master endpoint response includes a demoCopy
object (only while the pilot is enabled), with copied_verified if an
independent broker lookup verified the follower's contract. The actual
follower contract and transaction IDs are returned; compare them against
the second demo account's statement. A missing or ambiguous receipt
requires checking that statement, never an automatic retry. The existing
master acknowledgement remains valid even if the follower fails.

All direct-order traders using the same guarded endpoint can trigger this
pilot, so use only Manual Trader in the first test. Normal default-off paths
remain unchanged. There is no general live copy activation, automatic
repeated copying, general follower settings/credential integration, or
persistent follower settlement ledger yet. No real account execution.
