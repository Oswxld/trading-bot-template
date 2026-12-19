# Recurring Demo broker copying (operator review required)

This route replaces the one-follower/one-copy pilot for explicitly enabled installations. It sends actual Deriv Demo contracts (virtual balances), not hypothetical paper orders. No new real-account execution or deployment configuration is introduced.

Apply the reviewed migrations in order on the private tenant database, after the existing credential, settings and master-claim migrations:
1. `sql/demo-copy-consent.sql`
2. `sql/demo-copy-orders.sql`
3. `sql/demo-copy-rise-fall.sql`

Enable only after review and an isolated Demo verification:
- Existing configured master Demo + Real IDs, private tenant database role, PAT application and credential vault;
- Existing Demo master endpoint/transport flags;
- `COPY_TRADING_DEMO_CONTROLS=true` (Demo token registration and explicit, revision-bound start/pause/resume/stop);
- `COPY_TRADING_DEMO_ORDER_DISPATCH=true` (when controls also enabled).
- Set `COPY_TRADING_DEMO_PILOT_ENABLED=false`; the legacy pilot is retained only as an explicitly armed compatibility path, and never runs when the recurring route is enabled.
- Existing quote flag is still required for Analysis Auto Trader quote purchases.

Followers register their Demo account, save stake/risk settings, refresh permission and explicitly start copying. Old paper sessions and the legacy pilot PAT do not confer recurring authorization.

Each independently verified master purchase selects enrolled active same-mode, same-currency followers. A durable unique reservation per master contract/transaction and follower prevents replay; current settings, risk limits, permissions, account ownership, balance and broker receipts are checked. Known open receipts are read-only reconciled on later master events, before attempting a new reservation. Unknown outcomes stay reserved and are never automatically retried. Account-level loss/exposure limits are not reset by re-enrollment.

Current guardrails: USD master and same-currency followers; paginated candidate discovery has no fixed follower-count cap. Shared configurable dispatch concurrency defaults to 32 workers per broker app per process and stale events are skipped after 20 seconds. No queue or delayed order replay. See COPY_DISPATCH_SCALE.md for capacity settings and limitations. True broker connectivity and latency remain unverified; very short contracts may settle differently on follower accounts. Reports still need live ledger-backed metrics. Do not enable on production without explicit approval.
