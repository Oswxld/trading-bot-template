# Copy settings contract (Phase 5A)

The shared pure validator accepts the three existing sizing modes and requires
explicit positive maximum stake, maximum concurrent contracts, stop loss,
and take profit. It does not save, activate or execute trades.

Initial implementation limits are conservative application bounds, not Deriv
broker limits: two decimal places, 0.01–1,000,000 account-currency units per
monetary field, multiplier 0.01–100, and 1–100 open contracts. Fixed stake
cannot exceed the maximum stake, and the maximum stake cannot exceed stop
loss. All bounds are provisional and require user review. Currency-specific
precision, minimum stakes and supported contract terms need broker checks.

The next storage phase must bind settings to the tenant, verified follower
account, account mode, account currency, exact pending enrollment record,
and settings revision; use atomic compare-and-set writes. A replacement or
revoked enrollment cannot inherit settings automatically. No execution
permission is implied by storing a valid draft. The execution/risk phases
must reserve aggregate worst-case exposure atomically, including open and
uncertain contracts; a stop loss cannot guarantee an exact realized loss cap.
Cross-currency exact or multiplier sizing must not be assumed equivalent.

## Phase 5B — settings storage

Apply copy-settings.sql only after credential-store.sql in a reviewed
environment. Each settings row references the exact tenant-scoped enrollment
record. The account, mode, currency and designated master are inherited
from that immutable parent, not separately supplied by a browser.
Monetary values and multipliers are stored as integers scaled by 100;
this is application precision, not a guarantee of broker currency precision.
A database trigger checks that the parent is pending and locks it against
concurrent revocation during writes. Revision starts at 1 and increments
by exactly one for updates. RLS hides historical settings after revocation.
Replacement enrollment requires its own settings. No execution state is
stored or enabled by this table. Phase 5C must add account verification,
fixed SQL query allowlisting, optimistic revision checks and API integration.
This schema has not been applied to a live database.

Phase 5C.1 adds a server-only storage adapter. Each call verifies broker account membership and currency, uses an exact pending record, and saves with compare-and-set revision predicates (0 means initial creation). Conflicts require a fresh read; no automatic retry or execution authorization. The HTTP API and dashboard are not connected yet.
