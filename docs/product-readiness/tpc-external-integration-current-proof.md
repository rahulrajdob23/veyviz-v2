# TPC External Integration Current Proof

Generated from checked-in evidence on 2026-07-11. This is a read-only reconciliation; no provider send, Kubernetes/GCP/RPI mutation, secret payload read, or credential output was performed.

## Result

Final status: `BLOCKED`

The lane has useful diagnostic tooling and several source/configuration proofs, but current external integration is not production-proven. Historical issuance, mock canaries, configured routes, non-sending SMTP authentication, and provider-ID persistence support are not substitutes for current authority activation or end-to-end correlation.

Canonical machine-readable evidence:
`artifacts/product-readiness/tpc-external-integration-current-proof.json`

## Pukalakkatt Certificate

Current status: `INACTIVE` based on the latest available Device Identity authority readback in `context/CURRENT_TASK.md`.

- The July 5 artifact `artifacts/product-readiness/service-client-puk-final-proof.json` proves that a certificate was issued with a Pukalakkatt tenant SAN and successfully used for same-tenant LPR ingest.
- The later July 10 authority readback says mapped Pukalakkatt device `test` has no active certificate.
- Therefore prior issuance is proven, but current activation is not. Product-owned re-enrollment and a fresh Device Identity readback are required. No certificate, key, password, or bootstrap token should be recorded.

## SD And HD_AI

Diagnostic tooling is present:

- `tools/product-proof/check-service-client-hd-ai-stream.mjs`
- `tools/product-proof/check-simultaneous-sd-hdai-streams.mjs`
- Focused unit tests for both tools

Final runtime proof is absent. The checked-in service-client `hd_ai`, browser `sd`, and simultaneous `sd + hd_ai` artifacts all remain `BLOCKED`; there are no final-deployment per-camera samples proving authorization, publisher presence, decoded reads, continuity, or simultaneous operation.

## Provider Correlation

Positive but insufficient evidence:

- Provider and mock-canary tooling exists.
- Reports SMTP non-sending authentication passed.
- Durable storage of provider message IDs and last provider status is source-proven.

Missing evidence:

- No final live alert-email provider ID.
- No final live WhatsApp provider ID.
- No final live report-email provider ID.
- No chain from a Product delivery-attempt ID to a sanitized provider ID and recipient-side delivery result.

Provider sends remain prohibited in this lane. Correlation can only be closed after explicit send approval and evidence from both Product and provider/recipient sides.

## Webhook And Callback State

The Veyviz sender contract and required correlation headers are configured, but receiver acceptance is not proven.

- Latest watchlist canary: HTTP `400`, `watchlist_webhook_signature_invalid`.
- Latest topology canary: HTTP `401`, `forensics_auth_required`.
- No `2xx` receiver request ID was captured.
- No receiver log was matched to the Veyviz event ID.
- Forensics callback route configuration and mock contract exist, but the strict gate reports the processor inactive and callback evidence missing.

The external receiver must repair HMAC verification and topology route authentication, return a request ID on success, and provide a receiver-log event-ID match. Forensics requires approved real processor activation before submission/callback correlation can be run.

## Exact Blockers

| Blocker                                       | Owner                                                          | Required evidence                                                                        |
| --------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `PUKALAKKATT_ACTIVE_CERTIFICATE_MISSING`      | Product / Device Identity enrollment owner                     | Fresh authority readback showing an active certificate after Product-owned re-enrollment |
| `SD_HD_AI_FINAL_RUNTIME_PROOF_MISSING`        | TPC stream proof lane                                          | Redacted final-deployment `sd`, `hd_ai`, and simultaneous per-camera samples             |
| `PROVIDER_END_TO_END_CORRELATION_MISSING`     | TPC provider canary lane and provider/recipient evidence owner | Product attempt ID, sanitized provider ID, and recipient-side result per channel         |
| `WEBHOOK_RECEIVER_CORRELATION_MISSING`        | External webhook receiver owner                                | `2xx` receipt/request ID and receiver log match to the Veyviz event ID                   |
| `FORENSICS_CALLBACK_NOT_ACTIVE_OR_CORRELATED` | Forensics processor and callback integration owner             | Approved activation plus correlated submission and callback IDs                          |

## Reproduction

```text
node --test tools/quality/tpc-external-integration-current-proof.test.mjs
node tools/quality/tpc-external-integration-current-proof.mjs --output artifacts/product-readiness/tpc-external-integration-current-proof.json
```

The reconciler reads checked-in evidence only. It does not contact providers, access secret values, or mutate infrastructure.
