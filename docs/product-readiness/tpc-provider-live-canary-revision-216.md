# TPC Provider Live Canary - Helm Revision 216

Generated: 2026-07-09

## Result

Status: PARTIAL_PASS

The final TPC deployment at Helm revision 216 accepted the provider live canary through the public app/API and external service-client ingest path.

This proves:

- App health passed at `https://app.veyviz.com/api/healthz`.
- Runtime notification provider config is mounted with AiSensy as primary WhatsApp provider.
- Twilio WhatsApp is disabled in runtime config for this rollout.
- A fresh temporary service-client was created for the canary because older local bootstrap bundles were expired.
- Alert media upload URL was issued.
- Alert media upload succeeded.
- Service-client alert ingest was accepted.
- Report email send was requested.
- Alert readback was queried.

## Canary Scope

- Tenant: `kgf-studio`
- Run ID: `tpc-provider-canary-1783617908836`
- Helm revision: 216
- Expected provider sends: 3
  - alert email
  - AiSensy WhatsApp
  - report email

The operator send cap was 5. This run stayed under that cap.

## Remaining Strict Proof Gap

The generated canary artifact explicitly states that strict provider delivery evidence still requires provider-side log correlation for the same run ID:

- Brevo/SMTP message reference for alert email
- AiSensy provider message/reference for WhatsApp
- Brevo/SMTP message reference for report email

This is not a secret wiring blocker. The mounted runtime secret and product path were usable. The remaining gap is delivery observability/provider acceptance correlation from the exact product-created sends.

## Tooling Gap Found

The existing bootstrap helper did not include the tenant id required by the current bootstrap-cert endpoint. A runtime-only local exchange script was used to include `tenantId`; no certificate, private key, token, or password was committed.

Required follow-up: update the committed service-client bootstrap helper/spec so external teams can exchange bootstrap tokens without private runtime patches.

## Final Gate Impact

`providerCanariesPassed` remains `false` for strict production GO until provider message/request IDs are correlated from the final deployed product path.
