# Phase 3 — white-label master and follower management

Implemented on the existing broker-only Dwellio schema, with no added tables
and no new production data. Both real and demo accounts use the same
management flow with independent account-mode and site bindings.

- A verified USD Deriv account can create a master profile. The profile
  starts with new-follower enrollment closed and broadcasting stopped.
  It needs no separate master PAT: master trades come from the user's
  authenticated website trading engines.
- A master can edit the display name, open/close new-follower enrollment,
  and use the existing managed broadcast controls and verified reports.
- Followers can search a paginated same-site, same-mode directory. Only
  active masters accepting new followers are listed. The site's
  administrator-designated default profile appears first when eligible.
  A follower selects the master account ID, not that master's token.
- Enrollment verifies the follower's OAuth account and separate PAT,
  binds explicit consent and the credential envelope to that selected
  master, and starts pending. The existing saved fixed/exact/multiplier
  stake settings and maximum stake, concurrency, stop loss and take
  profit controls apply. Start/resume still requires fresh explicit
  mode-specific consent to the saved configuration. Pause/stop and revoke
  use the stored relationship, not a browser-supplied master identity.
- A follower can revoke the stored authorization to select another master
  or become a master; a master must stop broadcasting before leaving
  master status. Profile role changes and broadcast writes serialize on
  the existing broadcaster advisory lock. The database role conflict
  trigger remains authoritative. A stopped broadcast or revoked consent
  cannot cancel a broker request that has already been submitted.
- Master dashboard queries are scoped to the exact registered master.
  A follower dashboard is bound to their currently enrolled master;
  old relationships remain in the ledger but are not presented as the
  currently selected master's activity. Balance disclosure still
  requires an explicit separate opt-in.

## Deployment and validation

All activation remains off until the operator provisions a particular
Dwellio site identity. Set the following explicitly per site only after
validation. No secrets are exposed to the client:

- COPY_TRADING_PROVIDER=bulk
- COPY_TRADING_SITE_ID, COPY_TRADING_DATABASE_ROLE, COPY_TRADING_DATABASE_URL,
  COPY_TRADING_DATABASE_PROJECT_REF, COPY_TRADING_CREDENTIAL_KEY,
  CLIENT_ID, OAUTH_REDIRECT_URI, COPY_TRADING_PAT_APP_ID (Phase 1)
- COPY_TRADING_BULK_MANAGEMENT_ENABLED=true and
  COPY_TRADING_DASHBOARD_ENABLED=true for management.
- COPY_TRADING_MASTER_BROADCAST_CONTROLS=true and the existing mode-specific
  consent, enrollment, master routes and dispatch flags when activating
  that mode. COPY_TRADING_BULK_DEMO_ENABLED and
  COPY_TRADING_BULK_REAL_ENABLED remain separate and default off.
  Bulk transport now requires both management and dashboards to be enabled;
  disabling either prevents dispatch rather than leaving users without
  controls. Build-time flags and server flags must agree.

The administrator can designate the intended site owner's verified
registered account as the default in the private master_profiles registry,
separately for demo and real. Tenant users cannot self-designate as default.
Adding sites is a registry/onboarding operation, not a new database or
hardcoded count limit.

Supported currency in this management phase is USD (the existing real
master route and P/L dashboard operate in US cents). Stop existing trader
runs before changing roles and begin a new run afterwards: an already
running browser engine may hold its previously resolved direct or server
route. Account switches and stale revisions must be reverified.

CI uses a disposable two-tenant PostgreSQL database and fabricated
broker account responses. The fixture does not place any orders, call
Deriv or validate Beta endpoint latency. Before activating a real site:
provision a restricted per-tenant login and its independent secret,
validate with two genuine demo accounts through an approved site, confirm
the broker returns independently verifiable receipts, measure capacity and
timing, and explicitly approve any production activation. No genuine
demo/real purchase, production deployment or real-account enablement is
included in this phase.
