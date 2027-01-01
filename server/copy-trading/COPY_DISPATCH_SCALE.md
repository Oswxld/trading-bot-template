# Scalable copy dispatch, Demo and Real

The former all-or-nothing 100-follower limit is replaced with UUID keyset pages of 128. The complete eligible set is validated before the first reservation. No configured total-follower cap remains. A page failure or stale receipt fails closed; duplicate and risk enforcement continue in PostgreSQL. This change requires no additional tables.

## Capacity knobs (server-side only)

- `COPY_TRADING_DISPATCH_CONCURRENCY`: 32 by default; configurable from 1 through 128. Workers scale to the eligible set size, with a shared per-broker-app process budget across concurrent master events. This is a process-local backpressure mechanism, not a broker limit or a guarantee of throughput across instances.
- `COPY_TRADING_DATABASE_POOL_SIZE`: 12 by default (1–32). Master HTTP handlers reuse the TLS-verified restricted database pool for all queries in an invocation; role, RLS and column permissions are still checked in transactions. Other endpoints retain their prior connection behavior. The pool closes at the end of the invocation.
- `COPY_TRADING_WARM_BROKER_SESSIONS=true`: opt-in process-local warm socket reuse. A verified successful follower order can retain an idle connection for 60 seconds (maximum age five minutes; 256 idle connections, not a follower cap). Each new order still reads the current encrypted credential, independently checks ownership, matches the account balance, reserves risk and rechecks permission before buy. Sessions are separated by tenant/master IDs, broker app, account mode, account ID, currency and credential fingerprint; no plaintext PAT is retained. Request IDs are unique on each socket. Ambiguous buys close the connection and never retry. Independent follower receipt verification remains mandatory.
- Existing real and demo dispatch and explicit consent flags remain required and default off.

## Master purchase connections

On managed bulk broadcasts, each order verifies ownership with the broker. The purchase handler can use that result once for the same operation, account, mode and credential. If the result is two seconds old by the time the registry and broadcast checks finish, the handler checks ownership again. It never carries the result over to the next order.

The server can reuse an idle purchase socket for sequential orders on the same process. The site, credential, account, mode, currency and broadcast revision must match. Each order still requires a fresh balance check and a durable claim. Concurrent orders use separate connections. A failed or ambiguous attempt discards its connection without retrying. Contract verification after a buy continues to use an independent connection.

Reuse is enabled by default for these managed bulk orders. Set `COPY_TRADING_WARM_MASTER_SESSIONS=false` to force a new connection for each purchase. Setting `COPY_TRADING_WARM_BROKER_SESSIONS=false` also disables master reuse. Follower connections still require their own opt-in above. Idle master sockets expire after 15 seconds or 60 seconds of total age, with at most 32 idle sockets per process. No keepalive or background polling runs.

Run `node --test server/copy-trading/master-purchase-socket.test.mjs` to check both modes with a mock broker. Before a production rollout, verify timing and reconnect behavior on a hosted demo deployment.

## Verification and deployment boundaries

The mocked scale tests exercise 260 candidate records, then 120 distinct followers per mode over two master events (240 verified mock purchases per mode) including duplicate replay and warm connection reuse. They also test shared concurrency and stale queued work. This is not a live Deriv capacity benchmark.

The 20-second purchase freshness cutoff is preserved; slower or blocked followers may be skipped and never receive a delayed replay. Known open receipts are reconciled on later master events in both modes; unknown purchase outcomes remain reserved. No paper transactions are introduced.

A Vercel invocation may be cold or run on another process, so a warm connection is opportunistic, not an always-on connection or an across-instance guarantee. Reliable pre-warming of all active followers and horizontal coordination require a separately hosted long-running execution service and broker capacity validation. Do not enable warm broker sessions or real execution in production solely on mocked test results. No actual broker purchase is made by these tests.
