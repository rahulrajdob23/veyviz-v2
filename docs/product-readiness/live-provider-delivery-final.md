# Live Provider Delivery Final

Generated: 2026-07-05

Result: **BLOCKED**

What passed:

- KGF service-client certificate bootstrap succeeded for `mock-test`.
- Alert media signed upload URL was issued and the canary image uploaded.
- Existing-type KGF alert ingest was accepted with HTTP `201`; request ID `c338467c-f514-4f08-939a-a2665bd12e7d`.
- Report generation returned HTTP `201`.

What remains blocked:

- No Brevo/SMTP provider message ID was exposed for alert email.
- No Twilio WhatsApp Message SID was exposed.
- No durable report email delivery lifecycle or provider message ID was found.
- Watchlist webhook returned signature invalid.
- Topology webhook returned unauthorized.
- Redis external publisher TCP `16379` timed out despite Tailnet ping working.
- Signed URL read/expiry negative proof was not completed.

Machine artifact: `artifacts/provider-canaries/live-provider-delivery-final.json`.
