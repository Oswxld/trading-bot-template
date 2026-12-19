# Deriv legacy native copy trading (Phase 1)

This provider manages Deriv's native Options copying relationships. It does not
replicate orders in our application, place follower purchases, store credentials,
or require a database. Existing custom copying remains separate for migration.

## Configuration

| Environment variable | Purpose |
| --- | --- |
| `COPY_TRADING_PROVIDER` | `legacy-native` selects the native provider and disables custom master execution/dispatch. Unset or `custom` retains the old provider. Other values fail closed. |
| `COPY_TRADING_LEGACY_APP_ID` | Numeric App ID registered for the legacy WebSocket API. |
| `COPY_TRADING_NATIVE_LINKS_ENABLED` | Keep unset/false until the release checks below are completed. Enabling master copying and starting new links are deliberately gated. Status, preview, statistics and stopping existing links remain available. |

No deployment or environment changes are required to run the mocked tests.
Do not activate both replication mechanisms on the same accounts. Drain or
disable older custom deployments before migrating; existing native relationships
must be stopped at Deriv before switching back to custom replication.

## Native management API

POST `/api/copy-trading/native` with same-origin JSON and an Authorization bearer
header containing the requesting user's **own legacy API token**. Do not send
new Options OAuth/OTP credentials or put tokens in URLs. Tokens are used for the
request only, never persisted by this implementation, and must not be logged.

| Action | JSON fields in addition to `action` | Broker operations |
| --- | --- | --- |
| connect | none | authorize |
| status | accountId | get_settings, copytrading_list |
| set-allow-copiers | accountId, allowCopiers (boolean) | copytrading_list, get_settings, set_settings |
| master-preview | accountId, masterToken | authorize master with separate read-only token, get_settings |
| verify-master-token | accountId, masterToken | authorize a separate read-only token for the same master account, verify allow_copiers |
| statistics | accountId, traderId | copytrading_statistics |
| start | accountId, masterAccountId, masterToken, filters | verify identities, scope, eligibility, existing links; copy_start |
| stop | accountId, masterAccountId | copytrading_list, copy_stop |

The broker must authorize the supplied account ID. Use the returned ID from
connect, not a guessed mapping from the new Options account. The user's token
needs read/admin for status and trade as well for starting; the shared master
token must be read-only. Returned summaries omit token fields and unrelated
personal data. The start request is limited to real-to-real, same-currency
relationships for now. The broker decides final eligibility.

The optional filters object supports `minTradeStake`, `maxTradeStake`, `assets`
and `tradeTypes`. Omitting an individual filter leaves it unspecified. Limits
must be positive and the minimum strictly less than maximum when both exist.
Filters are sent to Deriv as documented. They are not fixed stake or multiplier
settings. We do not calculate the copied stake, or assume whether a limit
resizes or excludes a trade.

An unconfirmed mutation is never automatically retried. Refresh broker status
and resolve the actual state before repeating an action. Stopping copying and
changing the master permission are distinct operations; stopping an existing
link must not be represented as closing outstanding contracts.

## Release checks (not yet completed)

- Current ordinary trading uses the new Options API and PKCE authentication.
  Deriv documents its new-platform legacy account access as historical/read-only.
  The legacy developer dashboard at https://legacy-api.deriv.com/dashboard/
  now redirects to the new developer portal, and Deriv's legacy staging site
  displays a retirement notice. Neither retained legacy documentation nor mocked
  tests establish live availability. Verify with Deriv that native copy
  management is still supported for the intended active accounts before enabling
  this provider for users. The UI links to legacy token instructions rather
  than presenting the redirected dashboard as a working legacy token creator.
  Do not assume those accounts or tokens support the legacy WebSocket copying API.
  Confirm which active trading accounts can use native copying and whether
  trades placed through the website's current engines are copied by Deriv.
- Verify account authorization, settings, list/statistics and actual broker
  copying behavior, stake filters and contract eligibility using explicitly
  authorized accounts. No actual orders were placed in Phase 1 tests.
- Verify role changes and stop behavior against the broker.
- Legacy documentation restricts master opt-in to real accounts. Demo native
  copying is not claimed. Commission eligibility and exact stake calculation
  also remain unverified.
- Keep activation gated until these checks pass. No production configuration
  changes have been made.

## Phase 2 — master interface

When the native provider is selected, the copy workspace shows role selection
instead of the custom management consoles. A signed-in website user can connect
a separately authorized legacy account; the UI identifies both accounts without
assuming they correspond. For master management, use a dedicated Read + Admin
legacy token, without Trade or Payments permissions. The private management
token is held in memory for this connection and is cleared on disconnect or
session change. It is not the token to share.

The UI loads broker status, requires explicit consent to enable Allow Copiers,
and refreshes status after a change. An unknown result blocks further changes
until status is refreshed. An existing follower relationship blocks master
activation. Disabling Allow Copiers remains possible when link creation is
gated, and is not represented as termination of existing relationships.

Create a separate Read-only token on Deriv and use the verification screen to
confirm it belongs to the same master account. Only verified read-only tokens
can be copied through the interface, and no token is published or saved by the
website. The master screen lists copiers and can request broker-reported total
trades. Follower setup and the site owner's default master directory are
reserved for the next phase.

Sources: [legacy copy guide](https://legacy-docs.deriv.com/docs/copy-trading),
[request schemas](https://github.com/binary-com/websockets/tree/master/config/v3).

Tests: `node --test server/copy-trading/*.test.mjs`. The Phase 1 suite uses
mocked broker responses and validates provider separation, authentication,
filters, lifecycle, redaction, uncertain acknowledgements and origin checks.
