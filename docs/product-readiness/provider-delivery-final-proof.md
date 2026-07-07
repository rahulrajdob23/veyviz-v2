# Provider Delivery Final Proof

Generated: 2026-07-05T09:38:00Z

## Result

PASS. The Pukalakkatt provider canary produced durable provider delivery rows for:

- Alert email via SMTP.
- Alert WhatsApp via Twilio.
- Report email via SMTP.

Recipients, service-client material, SMTP/Twilio secrets, and storage/signed URLs were not committed.

## Runtime

- Environment: `vevyiz-tenants`.
- Helm release: `vevyiz-tenants`.
- Helm revision: `160`.
- App URL: `https://app.veyviz.com`.
- Ingest URL: `https://ingest.veyviz.com/ingest-api`.

## Deployed Images

- `alerts-service`: Cloud Build `a3f1061c-9170-4099-ae75-3df3421aec99`, digest `sha256:49bc594b838d4422cc4bd865689c45d6db35f0aa2473b8d9103035baa04c6bf9`.
- `web`: Cloud Build `ae4958de-ccb2-48dd-bd33-0ebbe0aa33ee`, digest `sha256:106c32819bac3cca35123ab167f6ad139307a8e5d10984b696cae173eabb3802`.
- `reports-service`: Cloud Build `3bb44157-e464-499f-91a3-f3722f7b89e9`, digest `sha256:4d3c2af9c70a8192cf9b4369e084e5afa9e0c7ebfa742220b24e59507ff2c84c`.

## Canary

- Run ID: `puk-provider-final-20260705T093327Z`.
- Tenant: `pukalakkatt-builders`.
- Canary type: `provider_canary__provider_final_20260705t093327z`.
- Alert source ID: `6a4a24f9c82e24b9d8358914`.
- Report source ID: `RPT-pukalakkat-20260705T093346-174`.
- Raw canary artifact reference: `artifacts/provider-canaries/puk-provider-final-20260705T093327Z/vendor-provider-live-canary.json`.
- Raw canary artifact is intentionally not committed; final JSON keeps only safe evidence.

## Provider IDs

| Surface        | Provider | Status | Provider ID                                         |
| -------------- | -------- | ------ | --------------------------------------------------- |
| Alert email    | SMTP     | sent   | `<a2455b3b-c7ab-bcab-bec8-0c7296c7dfa6@veyviz.com>` |
| Alert WhatsApp | Twilio   | sent   | `MMf31a7afb300429aedc8f5bce3bb84e35`                |
| Report email   | SMTP     | sent   | `<dfb4e949-4033-4d0a-2613-427529945802@veyviz.com>` |

## Validation

- `node --test tools/quality/vendor-provider-live-canary.test.mjs`: passed.
- `pnpm --filter @veyviz/reports test -- reports.service`: passed.
- `helm lint deploy/helm/veyviz-hub ...`: passed.
- `helm template ...`: rendered expected image digests.
- `helm upgrade ... --wait`: revision 160 deployed.
- `kubectl rollout status deployment/reports-service`: passed.
- `node tools/quality/runtime-slo-security-check.mjs` against `https://app.veyviz.com`: passed.
- Canary artifact scan for direct storage/signed URL patterns: passed.
