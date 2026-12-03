# OswaldTest analysis paywall pilot

Uses the existing verified same-origin identity endpoint to retrieve current access on opening the Analysis tab. Only a validated positive response renders the read-only historical and live analytics. Missing credentials, simulated identities, unavailable responses and inactive sites fail closed. Price and currency come from Supabase; no new tables, licenses or payment channels.

This is a UI pilot, not a strong server-side entitlement boundary for the existing browser-calculated statistics. Move proprietary paid calculations to a server endpoint enforcing the same entitlement before accepting money. The checkout control is disabled and explicitly indicates that no money is collected. No simulated identity bypass or paid trading automation is included. Other sites retain their existing behavior. Test genuine login, denied and granted access, disabled paywall, account change, deep link, inactive site and failed API responses before enabling checkout.

## 9.3 Checkout UI preview

A verified account requiring purchase can open a checkout preview from the existing paywall. Price/currency are taken from the existing validated access response, not hardcoded. The preview displays the read-only analytics license, planned M-Pesa method, disabled phone field and explicit no-payment notice. No phone collection, request submission, payment initiation or entitlement changes. Back and refresh preserve existing identity/access checks. The checkout component is reset when the verified receipt, account, price, currency or access-check attempt changes. Actual configured method discovery is deferred to 9.4. Only the existing OswaldTest pilot branch is changed; simulation disclosures and other websites are unchanged.
