# Dwellio bulk copy trading — Phase 1

A single Dwellio database hosts all white-label sites. The dedicated
`copy_trading_private` schema is tied by foreign key to the existing
`public.third_party_clients.id` registry, not to a mutable brand name or
browser-supplied tenant. Existing third-party tables are not altered.
No paper trading tables are required or installed in Dwellio.

## Broker-only migration order

Apply in one administrator transaction to an empty copy-trading schema
(the named SQL files have their own BEGIN/COMMIT for standalone testing;
strip those outer wrappers when combining into a single migration):

1. credential-store.sql
2. copy-settings.sql
3. master-order-claims.sql
4. real-master-order-claims.sql
5. demo-copy-consent.sql
6. demo-copy-orders.sql
7. demo-copy-rise-fall.sql
8. real-copy-consent.sql
9. real-copy-orders.sql
10. real-copy-rise-fall.sql
11. broker-copy-management.sql
12. third-party-bulk-site.sql

Each existing third-party client is registered disabled, with a deterministic
restricted role name `ct_<client UUID without hyphens>`. No LOGIN role, password,
master, follower, token, or purchase is created by migration. New white-label
sites need one new registry entry tied to their existing client ID. The database
administrator provisions one restricted LOGIN belonging only to
`copy_trading_store`, an independent credential key, and sets the registry's
approved OAuth/PAT app identifiers. Do not grant roles to each other or use
the postgres/service_role credentials in deployments. Do not mark a site
enabled until its provider is ready; keep the registry disabled if its third
party client is disabled or its domain/app configuration changes.

Each site's Vercel server environment will need the following (not configured
in Phase 1):

- COPY_TRADING_PROVIDER=bulk
- COPY_TRADING_SITE_ID=<third_party_clients UUID>
- COPY_TRADING_DATABASE_ROLE=<registered role>
- COPY_TRADING_DATABASE_URL=<restricted role connection URL, secret>
- COPY_TRADING_DATABASE_PROJECT_REF=<Dwellio project ref if using shared pooler>
- COPY_TRADING_CREDENTIAL_KEY=<independent 32-byte base64 key, secret>
- CLIENT_ID, OAUTH_REDIRECT_URI, COPY_TRADING_PAT_APP_ID matching approved site

The registry read is bound to the actual database login; it validates an
explicit site ID, canonical www/non-www domain, both app identifiers, and
enabled flag. PostgreSQL RLS separately enforces tenant login isolation and
the registered/enabled condition; ordinary Supabase client roles have no access.
The profile table supports many masters per website, a separately administered
default master per account mode, and same-site/mode follower enrollment only.
A role conflict is rejected by database checks. Existing encrypted credential
envelopes, saved risk settings, consent and real/demo order/receipt tables are
reused rather than introducing simulated orders.

The bulk provider remains inactive. Phase 2 must connect verified multi-master
registration and selected-master enrollment to the registry and credential
vault, update the existing routing/dispatch to use the verified dynamic master
context, and integrate Bulk Purchase. The old custom/legacy providers are not
fallbacks for bulk. The actual pooler login and tenant credentials must be
provisioned and verified before enabling a site; no production application
deployment, tokens or copy relationship is activated by this migration.

The SQL fixture runs against a separate disposable PostgreSQL database;
server tests mock broker/network access. Do not run fixture data against Dwellio.
