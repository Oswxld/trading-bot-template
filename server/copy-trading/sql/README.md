# Copy Trading credential storage (Phase 4B.2)

This SQL is a reviewable PostgreSQL schema, not a deployed Supabase migration.
Choose a database and provision a separate restricted login for each website
before applying it. Do not apply to an existing project without review.
The application login must be a member of copy_trading_store, NOSUPERUSER,
NOBYPASSRLS, with no membership in other tenant roles or privileged roles.
Use TLS and a connection mode preserving the authenticated session_user.
Never use a shared service-role key or database owner connection.
Do not expose copy_trading_private via the Data API.
The adapter accepts a parameterized query function; the production factory
uses the pinned Postgres.js dependency. Actual database configuration,
revocation and enrollment endpoint are not wired yet.
The schema permits pending inserts and one-way revocation only; it cannot activate copying. Revocation clears the encrypted envelope and retains minimal consent metadata. Historical encrypted backups may persist until retention expires. A fresh registration gets a new record ID. Broker-side token invalidation is separate.
The test SQL is for a disposable database only. It creates fixture roles.

## Restricted connection adapter

The connection adapter checks the authenticated database role and active RLS
inside the same transaction as the fixed pending-enrollment insert. It
requires TLS certificate verification in production and closes the connection
after the request. The CI integration uses the installed pinned driver and a
disposable local database. Only the test factory overrides TLS for local
fixtures. The production factory does not permit that override.
Actual database configuration remains outstanding. Do not submit real
follower credentials.

Revocation requires fresh broker account membership and exact account mode and record ID; it does not require the original PAT or encryption key. No public revocation endpoint is connected in this phase.
