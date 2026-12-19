# Phase 4 — onboarding and disabled site provisioning

Apply `sql/third-party-bulk-onboarding.sql` after Phase 1–3. It reuses
Dwellio's existing third-party client IDs and automatically reconciles new
websites and changes to domains, OAuth IDs, client active status, and
reporting-app configuration. No fixed number of sites. A matching, enabled
Deriv markup reporting App ID is a **candidate**, not a confirmed Bulk
Purchase entitlement. The reporting PAT is never read, copied or used.
An absent/mismatched reporting configuration requires a compatible PAT App ID
to be selected by the operator; the OAuth trading App ID remains separate.
Changing the identity/candidate or deactivating a site disables it, and
reactivation requires explicit review. Invalid domains are not registered.

## Prepare one website

Run the dedicated operator CLI from a trusted machine after installing
repository dependencies. Do not put credentials into a client deployment,
commit, conversation, process arguments or stdout. Load the Dwellio
PostgreSQL administrator connection string (direct or session pooler, port
5432, TLS) into `COPY_TRADING_PROVISION_ADMIN_DATABASE_URL` and a Vercel
token scoped to the intended team into `COPY_TRADING_PROVISION_VERCEL_TOKEN`
using a secure local environment. These two operator secrets are never sent
to the client website.

First run the read-only preflight:

```sh
node server/copy-trading/provision-bulk-site.mjs SITE_UUID VERCEL_PROJECT_ID auto VERCEL_TEAM_ID
```

The auto option selects the existing reporting App ID candidate, without reading its token. Supply an explicit compatible PAT App ID instead if no candidate is available;
the explicitly chosen App ID remains unverified until the broker pilot.
The tool checks the tenant role is absent, site is active but disabled,
the Vercel project has the site's verified domain (or its verified same-project www counterpart), production OAuth variables exist,
and no existing copy trading variables would be overwritten. It refuses
ambiguous, previously provisioned or conflicting sites.

After reviewing the dry run, add `--apply` to prepare the site. A unique
restricted PostgreSQL login and AES key are generated in memory; the tool
checks the restricted connection using the actual server adapter and
writes the new variables directly to the matching Vercel project's
production environment. The database URL and encryption key use sensitive
environment variables. No owner connection or reporting PAT is placed
in Vercel. The registry and all copying flags remain disabled. It does not
deploy, register a master, call Deriv, or place orders. Vercel changes
only take effect on a subsequent authorized deployment. This tool does not
yet run automatically from the admin website.

If any step fails after database provisioning, keep the site disabled.
Check the registry login and Vercel environment keys using metadata only;
do not retry or overwrite blindly. Remediate the partial configuration
through a trusted administrator. The CLI intentionally refuses existing
logins to protect encrypted follower data and prevent credential rotation.

Before a pilot, confirm deployed OAuth app and origin match the registry,
select a verified site owner's demo master profile, verify the selected
Deriv PAT app supports the Beta endpoint, and explicitly approve a
controlled demo validation. Do not enable real orders based only on a
candidate ID or mocked tests. Any in-flight broker request cannot be
cancelled by disabling the site.
