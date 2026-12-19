# Phase 6 — Master Admin onboarding and manual Vercel setup

Master Admin can prepare a disabled site's copy trading credentials through
its already verified AAL2 session. After saving a new or existing website,
choose either the matching reporting App ID candidate or a dedicated PAT App
ID. No markup PAT or master trade PAT is read or stored by provisioning.

Apply `sql/third-party-bulk-admin-provisioning.sql` after the Phase 4
registry sync. Its two public RPCs are SECURITY INVOKER wrappers around
strictly scoped private helpers. Only a current verified master-admin
session can call them; private registry access and all tenant permissions
are unchanged. Preparation creates exactly one deterministic restricted
login, with a SCRAM verifier, saves the selected App ID, and writes a
credential-free audit event. Inactive websites may be prepared without
enabling their registry; no real/demo copying flags are activated.
Duplicate preparation is refused; existing credentials are never rotated.
If the response is lost, review the site and arrange trusted operator
recovery rather than blindly retrying.

The admin server generates each login password and AES key in memory and
presents them only once with the remaining environment variables. It
never stores the plaintext password or AES key and never transmits a
Vercel token or invokes Vercel. The operator manually pastes the generated
package into the correct site's production environment settings. Treat the
database URL and encryption key as sensitive. Save them securely before
leaving. No existing OAuth, markup, payment or social configuration changes.

One non-secret admin deployment variable is required:
`COPY_TRADING_SESSION_POOLER_HOST` — the exact Dwellio session pooler
hostname shown by Supabase Connect (port 5432, role.project-ref).
Do not guess the pooler cluster from its region. No database owner
password or Vercel token is needed in the admin app. Provisioning will
refuse to create a role until the host is configured. A candidate App ID
is not proof of Bulk API eligibility. Preparation is not live broker
validation, deployment or activation. All flags remain off until explicit
pilot approval.
