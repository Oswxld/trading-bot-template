# C.4 — isolated session security design and QA rehearsal

## C.4.1–C.4.3: design
- Keep the existing private PostgreSQL QA metadata table separate from credentials. Do not reuse auth.sessions or login history. No actual credential store is provisioned here.
- A future independent identity host would need a server-only credential boundary, short-lived encryption keys managed separately from stored data, authenticated encryption bound to the session context, and explicit deletion on logout and expiry. PKCE verifier and state are single-use. No refresh-token retention by default.
- Use narrowly scoped authorization, not a shared service-role credential distributed to websites. Authentication must be independent of the trading application and test-kit identity. Do not accept real broker credentials into this QA service.
- Treat database and application logs as non-secret channels; do not log tokens, authorization codes, keys, or PKCE material.
- A session expiry check denies use immediately; a separate authorized cleanup job is required for timely physical deletion. No scheduled cleanup is installed here.

## C.4.4–C.4.6: rehearsal
The fixture-lifecycle service takes an injected trusted QA authentication function and the existing PostgreSQL fixture adapter. It accepts only synthetic bindings and never takes a credential payload. Its AES-GCM envelope encrypts a fixed non-secret marker to demonstrate contextual binding and tamper rejection. The test key is generated or fixed for fixtures, never a production key. The envelope is an in-process test proof, not a real session cookie or durable credential. The SQL adapter retains only phase, expiry and revision metadata.
Tests compose the service with the actual SQL adapter and a mocked SQL executor, exercising independent workers, conditional transitions, replay, logout, isolation, expiry, and unauthorized access. No network or database credential is used by CI. Live SQL lifecycle tests were previously performed separately. No OAuth exchange, customer registration, live entitlement, checkout, or production integration is part of this rehearsal.

## Deferred
C.4.7 deployment review is intentionally deferred. Real credential persistence, dedicated host authentication, and a verified isolated OAuth callback are not implemented or approved by this rehearsal. The synthetic service must not be mounted in an existing trading website. No environment settings, live permissions or deployments are changed.
