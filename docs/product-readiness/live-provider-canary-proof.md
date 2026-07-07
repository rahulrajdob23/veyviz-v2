# Live Provider Canary Proof

Generated: 2026-07-04T04:45:39Z

Branch: `codex/fpc-provider-canaries`

Scope: final production closure provider canary proof for alert email, alert
WhatsApp/Twilio, Reports SMTP auth preflight, report email delivery, watchlist
webhook receiver, topology webhook receiver or no-push decision, Redis
publisher external connectivity, GCS signed upload/read, and forensics
processor callback when enabled.

No deployment, Terraform, Helm, Secret Manager, live database, DNS, or provider
configuration changes were made. No live provider calls were run because this
shell has no approved live provider endpoints, credentials, recipients, Redis
handoff, service-client media inputs, or forensics processor activation inputs.
No secret values were printed.

## Input Presence

| Group                             | Present inputs | Total checked | Decision                                                         |
| --------------------------------- | -------------: | ------------: | ---------------------------------------------------------------- |
| Provider live alert/report inputs |              0 |            10 | Live provider canary blocked before send.                        |
| Reports SMTP preflight inputs     |              0 |             7 | SMTP verify blocked before provider auth.                        |
| Webhook live inputs               |              0 |             3 | Webhook live canary blocked before external call.                |
| Redis publisher inputs            |              0 |             7 | Redis connect/mutation blocked.                                  |
| GCS signed upload/read inputs     |              0 |             6 | GCS upload/read proof blocked.                                   |
| Forensics processor inputs        |              0 |             8 | Callback proof excluded/blocked until real processor is enabled. |

## Dry-Run And Fail-Closed Evidence

| Check                                             | Command                                                                     | Result                                                                                                                                                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider delivery envelopes                       | `node tools\quality\vendor-provider-mock-canary.mjs --json`                 | Passed. Alert email, alert WhatsApp, report email, explicit recipients, file-backed secret support, invalid-recipient skipping, PDF attachment shape, and secret non-leakage checks passed. |
| Webhook receiver contract                         | `node tools\quality\vendor-webhook-delivery-mock-canary.mjs --json`         | Passed. Watchlist and topology mock deliveries were accepted by the receiver harness with tenant match, signature verification, replay-window metadata, and no signing-secret leakage.      |
| Forensics processor contract                      | `node tools\quality\forensics-processor-mock-canary.mjs --json`             | Passed. Processor URL safety, allowlist, tenant header/body agreement, trusted callback URL, bearer redaction, callback client guard, and Helm wiring checks passed.                        |
| Webhook live fail-closed preflight                | `node tools\quality\vendor-webhook-live-canary.mjs --json`                  | Blocked before external call because `VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET` is missing.                                                                                                     |
| Reports SMTP auth fail-closed preflight           | `node tools\quality\vendor-provider-smtp-auth-check.mjs --json`             | Blocked before SMTP verify because SMTP host, username source, and password source are missing.                                                                                             |
| Redis external connectivity fail-closed preflight | `node tools\quality\redis-publisher-external-connectivity-proof.mjs --json` | Blocked before Redis connect because the handoff URL, CA file, expected host, expected port, and expected username are missing.                                                             |
| Redis live mutation fail-closed preflight         | `node tools\quality\redis-publisher-live-canary.mjs --json`                 | Blocked before mutation because `--run-live` and Redis matrix URLs were not supplied.                                                                                                       |

## Test Evidence

Passed after hydrating the worktree with repo-pinned `npx pnpm@9.12.3 install
--frozen-lockfile`:

```powershell
node --test tools\quality\vendor-provider-mock-canary.test.mjs tools\quality\vendor-provider-live-canary.test.mjs tools\quality\vendor-provider-smtp-auth-check.test.mjs tools\quality\vendor-webhook-delivery-mock-canary.test.mjs tools\quality\vendor-webhook-live-canary.test.mjs tools\quality\forensics-processor-mock-canary.test.mjs tools\quality\redis-publisher-external-connectivity-proof.test.mjs tools\quality\redis-publisher-live-canary.test.mjs
```

Result: `38/38` passed.

```powershell
node --test tools\quality\vendor-integration-live-safe-check.test.mjs tools\quality\production-vendor-readiness-plan.test.mjs tools\quality\vendor-bible-contract.test.mjs
```

Result: `43/43` passed.

## Canary Status

| Canary                                        | Status                                             | Provider IDs/status captured                                                                                    |
| --------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Alert email                                   | Dry-run passed, live blocked.                      | None. No SMTP/Brevo message id because no live send was authorized or configured.                               |
| Alert WhatsApp/Twilio                         | Dry-run passed, live blocked.                      | None. No Twilio SID because no approved recipient/provider inputs were configured.                              |
| Reports SMTP auth preflight                   | Fail-closed blocked.                               | None. No SMTP verify attempted because host/user/password sources are missing.                                  |
| Report email delivery                         | Dry-run passed, live blocked.                      | None. No report provider message id because SMTP preflight and live recipients are missing.                     |
| Watchlist webhook receiver                    | Dry-run passed, live blocked before external call. | None. No receiver request id because signing secret is missing.                                                 |
| Topology webhook receiver or no-push decision | Dry-run passed, live blocked.                      | None. No topology receiver request id and no accepted no-push evidence ref are present.                         |
| Redis publisher external connectivity         | Fail-closed blocked.                               | None. No Redis PING/message id because handoff URL/CA/metadata are missing.                                     |
| GCS signed upload/read                        | Test coverage passed, live blocked.                | None. No signed upload/read artifact because service-client cert/key, media, and visibility matrix are missing. |
| Forensics processor callback                  | Dry-run passed, live excluded/blocked.             | None. No processor task id or callback request id because a real processor is not configured in this shell.     |

## Resume Commands

Use these only after approved operator inputs are present in the environment or
approved non-secret evidence artifacts exist.

```powershell
pnpm run check:vendor-integration:provider-live-canary -- --run-id provider-live-YYYYMMDD-HHMM --output-dir artifacts/provider-canaries/provider-live-YYYYMMDD-HHMM
pnpm run check:vendor-integration:provider-smtp-auth -- --summary-out artifacts/provider-canaries/reports-smtp-auth-preflight.json
pnpm run check:vendor-integration:webhook-live-canary -- --tenant-id kgf-studio --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook --topology-webhook-url https://kgfaiservices.veyviz.com/api/topology/webhook --topology-mode push --json
pnpm run check:redis-publisher-external-connectivity-proof -- --expected-host <handoff-host> --expected-port <handoff-port> --expected-username <handoff-username> --out artifacts/provider-canaries/redis-publisher-external-connectivity-proof.json --json
pnpm run check:redis-publisher-live-canary -- --run-live --run-id redis-provider-live-YYYYMMDD-HHMM --out-dir artifacts/provider-canaries/redis-publisher --dashboard-evidence-ref <non-secret-dashboard-evidence-ref> --external-load-proof-evidence-ref <non-secret-load-proof-evidence-ref>
node tools\external-service\alert_media_upload_live_proof.mjs
node tools\external-service\alert_media_visibility_live_proof.mjs
pnpm run check:vendor-integration:live-canary -- --evidence-file artifacts/provider-canaries/live-provider-proof.json
```

For topology no-push, replace the topology push proof with an accepted
non-secret `VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE` reference and
run the strict live-canary gate with that evidence file.

For forensics, run a callback canary only after the deployed runtime has
`FORENSICS_PROCESSOR_ENABLED=true`, a real HTTPS processor base URL, exact
allowlist, approved source hosts, Secret-backed token source, and a real
registered callback service-client id.
