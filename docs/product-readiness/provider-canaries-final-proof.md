# Provider Canaries Final Proof

Generated: 2026-07-04T09:20:57Z

Agent: Agent 9, Provider Canaries

Branch: `codex/fpc-provider-canaries`

Approved environment used for live-safe reads: `vevyiz-tenants`.

## Result

Provider result: `BLOCKED`.

No SMTP, Twilio, webhook receiver, report delivery, or forensics processor live
provider success is claimed. Mock/source checks passed and live-safe runtime
wiring passed, but the approved live canary inputs and evidence references are
missing. The strict live-canary gate correctly remains red.

Required booleans:

| Boolean                          | Value   |
| -------------------------------- | ------- |
| `providerCanariesPassed`         | `false` |
| `smtpCanaryPassed`               | `false` |
| `twilioCanaryPassed`             | `false` |
| `webhookCanaryPassed`            | `false` |
| `forensicsProcessorCanaryPassed` | `false` |
| `reportDeliveryCanaryPassed`     | `false` |

## What Passed

- `vendor-provider-mock-canary` passed for alert email, Twilio WhatsApp, report
  email envelopes, explicit recipients, invalid-recipient skipping, PDF
  attachment shape, and secret non-leakage.
- `vendor-webhook-delivery-mock-canary` passed for watchlist/topology tenant
  match, signature verification, replay metadata, and secret non-leakage.
- `forensics-processor-mock-canary` passed for request shape, URL allowlist,
  tenant header/body agreement, callback URL, bearer redaction, callback guard
  source, and Helm token wiring.
- `vendor-integration-live-safe-check --project vevyiz-tenants` passed for
  deployed runtime posture, protected routes, live ConfigMaps matching Helm,
  provider flags, mounted Secret Manager file envs, and enabled secret versions.
- Focused provider/webhook/forensics/live-safe tests passed: `60/60`.
- Delivery receipt/status source tests passed after building local workspace
  library outputs: alerts delivery outbox `8/8`, reports service `19/19`.

## What Is Blocked

- SMTP auth preflight is blocked before provider verify because the canary
  process has no `SMTP_HOST` or `VEYVIZ_REPORTS_SMTP_HOST`, no `SMTP_USER_FILE`
  or `VEYVIZ_REPORTS_SMTP_USER`, and no `SMTP_PASS_FILE`,
  `VEYVIZ_REPORTS_SMTP_PASS`, or `VEYVIZ_REPORTS_SMTP_PASSWORD`.
- Alert email and Twilio WhatsApp live sends are blocked before login/send
  because `VEYVIZ_PROVIDER_CANARY_USERNAME`,
  `VEYVIZ_PROVIDER_CANARY_PASSWORD`, service-client cert/key paths, camera/floor
  and zone ids, and approved recipient env vars are missing.
- Webhook live canary is blocked before external delivery because
  `VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET` is missing.
- Topology cannot pass because there is no accepted
  `VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE`; in push mode it also
  needs `VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE`.
- Report delivery cannot pass because SMTP preflight is not proven, report
  recipients are not configured for the canary process, and no
  `VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE` provider receipt exists.
- Forensics processor cannot pass because the live-safe strict gate reports
  `FORENSICS_PROCESSOR_ENABLED` is false, and no real processor URL/allowlist,
  source-host allowlist, callback client id, token source, or
  `VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE` is present.

## Source Locations

- Approved project/namespace: `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:71`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:108`.
- SMTP and Twilio secret refs:
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:142`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:143`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:228`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:229`.
- Reports SMTP secret refs:
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:205`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:206`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:482`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:483`.
- Forensics processor token secret refs:
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:162`,
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json:274`.
- Approved Helm overlay runtime values:
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:433`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:434`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:439`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:465`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:466`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:467`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:472`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:473`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:475`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:476`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:477`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:478`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:479`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:480`,
  `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:481`.
- Forensics runtime template wiring:
  `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1048`,
  `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1049`,
  `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1073`,
  `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1075`,
  `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:11359`,
  `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:11360`.
- Live canary input contracts:
  `tools/quality/vendor-provider-live-canary.mjs:133`,
  `tools/quality/vendor-provider-live-canary.mjs:151`,
  `tools/quality/vendor-provider-smtp-auth-check.mjs:80`,
  `tools/quality/vendor-provider-smtp-auth-check.mjs:101`,
  `tools/quality/vendor-webhook-live-canary.mjs:11`,
  `tools/quality/vendor-integration-live-safe-check.mjs:66`,
  `tools/quality/vendor-integration-live-safe-check.mjs:101`,
  `tools/quality/vendor-integration-live-safe-check.mjs:682`,
  `tools/quality/vendor-integration-live-safe-check.mjs:761`.
- Delivery receipt/status source support:
  `libs/shared/src/domain/delivery-outbox.ts:67`,
  `services/alerts/src/services/delivery-outbox.service.ts:220`,
  `services/alerts/src/services/delivery-outbox.service.ts:264`,
  `services/reports/src/services/delivery-outbox.service.ts:207`,
  `services/reports/src/services/delivery-outbox.service.ts:251`,
  `services/reports/src/services/reports.service.ts:2831`.

## Guardrails

- No secret payloads were read or printed.
- Secret Manager inspection was metadata/version state only, using explicit
  `--project=vevyiz-tenants`.
- No Secret Manager edits were made.
- No Terraform apply, Helm upgrade, Cloud Build, kubectl mutation, runtime
  config mutation, provider configuration edit, or live DB mutation was run.
- The ambient gcloud project was not relied on.
- Provider success was not faked; provider IDs/request IDs remain empty because
  no live provider call reached a provider or receiver.

## Resume Inputs

To turn this green, provide the exact missing env/file inputs listed in
`artifacts/provider-canaries/provider-canaries.BLOCKED.json`, then rerun the
existing guarded commands. Do not paste secret values into command lines or
evidence files.
