# AI worker topology sync: external engineering guide

Use the small [standard-library Python reference client](../tools/clients/ai-sync-reference-client.py) temporarily on a laptop or N100 to mock an AI application's configuration store, then implement the same contract in your own service and language. It stores configuration; it does not run models, inference, AI jobs, camera admission, or readiness reporting.

On 2026-10-13, the temporary N100 client completed a real staging association read, snapshot fetch, durable mock configuration commit at cursor 113, and an accepted HTTPS applied report. The exact MQTT topic subscription was refused; notice-triggered apply and ACK remain unproved. Confirm broker admission with the operator before expecting wakes. HTTPS polling remains available independently.

## Identity and HTTPS contract

An administrator provides an existing active service-client mTLS certificate for the intended tenant with **Topology sync** (`topology.sync.read`). Inspect/register the client through `https://staging.veyviz.com/en/settings/service-clients` in the intended tenant, using the protected enrollment workflow. Never put bootstrap material, private keys, certificate contents, or signed URLs in chat, source control, or ordinary logs.

The protected base is **`https://ingest-staging.veyviz.com/ingest-api`**. Append these routes:

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/topology/ai-sync/association` | Current tenant/client binding and version |
| GET | `/api/topology/snapshot?includeMeasurementConfig=true` | Authoritative tenant-wide configuration |
| GET | `/api/topology/changes?after=<saved-cursor>&limit=100&includeMeasurementConfig=true` | Ordered changes after a committed cursor |
| POST | `/api/topology/ai-sync/applied` | Report durably applied configuration |

Reads and applied reports use `topology.sync.read`, not `ai.jobs.execute` or an AI job assignment. Human sessions and connector broker credentials cannot replace this service-client certificate. Readiness needs separate `topology.calibration_readiness.write` permission and is outside the sample.

The association response requires `tenantId`, `serviceClientId`, `associationVersion`, and `enabled`, and may include `connectorAgentId`. Reject other fields. Validate expected tenant/client, a positive safe integer version, and `enabled: true`; when returned, the connector must match the operator-supplied route. Hub owns the version. Refresh after certificate rotation, permission/client changes, and before using cached state or wakes. Applied-report validation checks tenant/client/association version; it does not prove an AI job assignment.

Snapshot `data` contains `sites`, `zones`, `cameras`, `cameraCalibrations`, optional `aiRuleCriteria`, and `nextCursor`. It is tenant-wide, not a worker-camera assignment, and contains no server configuration hash. The sample indexes entities by `id`, except AI rule criteria by `criteriaRevisionId`. Changes contain `cursor`, `entityType`, `entityId`, `type`, and `payload`; the sample supports `topology.<entityType>.upsert` and `.delete` for those collections. Keep `includeMeasurementConfig=true` when the AI service needs delivered measurement configuration.

1. Read current association, then fetch a snapshot for a new or changed association.
2. Validate and durably apply the configuration **before** persisting `nextCursor` or ACKing. Commit configuration and cursor together.
3. Poll with the committed cursor. Apply changes idempotently in increasing cursor order, then commit returned `nextCursor`. Never manufacture the next cursor; this topology implementation returns canonical decimal sequences within the JavaScript safe-integer range.
4. Save a pending applied report in the same durable commit. After commit, send it; restart/retry resends the same report without inventing a new revision.
5. HTTP 410 (`topology_cursor_expired`) on changes or reporting requires a fresh snapshot and durable apply before resuming. Do not repeatedly resend an expired cursor.

Applied report fields are `tenantId`, `connectorAgentId`, `serviceClientId`, `associationVersion`, `family: "topology"`, `revision`, `cursor`, and `status: "applied"`. The reference revision is `mock-<SHA-256 of canonical local mock configuration>`, a **client-generated revision**, not server hash verification. Hub checks binding, cursor validity, ordering and idempotency; acceptance cannot prove the AI service actually installed configuration. The schema also permits `status: "rejected"` with a route-safe `reason`; the sample stops without a new ACK on apply failure.

The reference bounds retries for HTTP 408, 429, 5xx and transient transport failures to four attempts with 1/2/4-second backoff, then waits for its next poll. Permanent denial, invalid contract and other permanent errors stop the client. Resolve identity/configuration rather than retrying denial forever. Preserve pending reports during outages.

## Optional MQTT wake

A wake only hints that authoritative HTTPS state may have changed. It contains no camera configuration, rules, credentials, paths, commands, or event facts. Polling must continue through missed, delayed, duplicate or unavailable MQTT delivery.

Topic: `tenants/<tenantId>/agents/<connectorAgentId>/ai-notices/<serviceClientId>`. QoS **1**, retain **false**, maximum **2048 UTF-8 bytes**. A topology notice has exactly:

```json
{
  "schemaVersion": "veyviz.ai-wake.v1",
  "noticeId": "notice-example",
  "tenantId": "tenant-example",
  "connectorAgentId": "agent-example",
  "serviceClientId": "client-example",
  "associationVersion": 7,
  "createdAt": "2026-10-12T12:00:00Z",
  "expiresAt": "2026-10-12T12:01:00Z",
  "kind": "ai.sync.changed",
  "family": "topology"
}
```

These illustrative values are not a current notice or staging identity. Route IDs are 1–180 characters matching `[A-Za-z0-9][A-Za-z0-9._-]*`. Reject invalid UTF-8/JSON, extra/duplicate fields, oversized payloads, wrong schema/kind/family, topic/routing mismatch, disabled/old associations, future creation and expiry. Compare against trusted current association and operator connector routing, never notice-supplied authority. Deduplicate notice IDs; out-of-order wakes trigger latest HTTPS reads and must never roll configuration backward.

The connector's authenticated broker identity and authorized local relay are **separate** from the HTTPS certificate. The Python sample creates no broker grants. The sibling `ai-sync-mqtt-relay.mjs` subscribes using an existing connector device certificate and an already installed MQTT.js module. Its route is an explicit N100 example near the top of the file; external teams must supply their authorized route. A service-client certificate does not imply broker subscription access. Optional `--wake-stdin` accepts newline JSON envelopes with exactly `topic` and `payload` strings, where `payload` is the notice JSON string. Missing/broken relay leaves polling active.

Run the relay separately, using protected absolute paths and the current association version, then feed its stdout to the Python client's `--wake-stdin`. Keep stderr separate from notice envelopes. The relay arguments are `--broker-url`, `--mqtt-entry`, `--device-cert`, `--device-key`, `--ca`, and `--association-version`. It uses MQTT 5, validates TLS, subscribes to exactly one topic at QoS 1, rejects retained or invalid notices, and never publishes. Its `--self-test` performs no connection. A denied subscription stops the relay; fix the existing association or broker configuration rather than widening access. Keep HTTPS polling active while recovering the relay.

Hub's internal publisher requires bridge `accepted: true` with matching `noticeId`; HTTP 200 alone is insufficient. Publication acceptance is separate from the worker's durable apply and applied report.

## Isolated reference-client check

Use Python 3 standard library on laptop or Linux N100. No product stack, server build, SDK, dependency installation or Cloud Build test suite is part of this exercise. Run the sibling mocks from an isolated temporary folder containing only the client and its test file:

```sh
python -B -m unittest discover -s . -p test_ai_sync_reference_client.py -v
```

On 2026-10-13, all 21 reference-client mocks passed on N100, and the relay boundary self-check passed without connecting. Tested client SHA-256: `f3cdb93525dd4b753e06ad00ac0b6cc6553d4b1c70265d72b1b70ae4845bf49a`; tests: `fd1e08de77da9569b8c82e20498e33e3d738b63cc049b5a99780840c3327aba1`; relay: `a0d77642a34aa8b005aea87b0c6427659078874a74038265ca1105032db473e0`. These mocks establish no live MQTT or external AI rollout result. Temporary N100 execution copies remain pending cleanup after live qualification. For live HTTPS protocol checking, from checkout root use protected PEM paths and operator-provided existing identifiers:

```sh
python3 -B tools/clients/ai-sync-reference-client.py \
  --base-url https://ingest-staging.veyviz.com/ingest-api \
  --cert /protected/session/client.crt \
  --key /protected/session/client.key \
  --tenant-id "$AI_SYNC_TENANT_ID" \
  --service-client-id "$AI_SYNC_SERVICE_CLIENT_ID" \
  --connector-agent-id "$AI_SYNC_CONNECTOR_AGENT_ID" \
  --state /protected/session/ai-sync-state.json \
  --poll-seconds 30
```

Windows uses `python -B` with protected Windows paths and the same arguments. Required flags alternatively use `AI_SYNC_BASE_URL`, `AI_SYNC_CERT`, `AI_SYNC_KEY`, `AI_SYNC_TENANT_ID`, `AI_SYNC_SERVICE_CLIENT_ID`, and `AI_SYNC_CONNECTOR_AGENT_ID`. Optional `--ca`/`AI_SYNC_CA` supplies an operator CA. Keep TLS verification enabled. One process owns each state file; protect its folder with host ACLs because state contains tenant configuration. The sample bounds HTTPS responses to 32 MiB and logs no configuration/credentials.

Stop with Ctrl+C. Remove only the exercise-created installed/running copy, state, temporary key/certificate copies, registration and relay resources through the operator's cleanup procedure. Do not delete shared credentials or existing registrations. Preserve this guide, reusable engineering source example, and sanitized results. The script creates no broker grant or registration.

## Replace the mock in your own service

The guarded `ai-sync-edge-alert-adapter.py` integrates the existing N100 worker's versioned camera/rule manifest watcher. Its `EdgeAlertApply` callback requires an independently scoped, Cloud-qualified manifest-pair plan tied to the exact HTTPS data and cursor. It preserves unowned entries, compares exact file preimages, retains a durable prepared transaction, and waits for error-free active worker generations plus matching loaded file bytes before returning an active receipt. Obtain the authoritative existing manifest export; do not convert the topology snapshot into guessed inference rules.

Use that callback with `Client(..., apply=adapter, actual_application=True)` and a fresh protected client state path. Actual mode rejects a prior mock cursor or pending ACK. It derives `worker-<camera-generation>-<rules-generation>-<digest>` from the validated active receipt, then durably commits that receipt, cursor and pending report before sending the ACK. The command-line sample remains the mock exercise; the actual adapter requires operator-supplied qualification, manifest paths and a real worker status reader. Source preparation is not live worker acceptance.

After interrupted activation, reconcile the durable prepared receipt before retrying. Restore owned manifest contents through a separately qualified inverse with new monotonic generations; the worker rejects rewinding old generations. Preserve existing camera configuration, units, identities and private evidence until actual application and inverse are proved.

`mock_projection(previous, data, snapshot)` demonstrates configuration collection upserts/deletes. `durable_write` atomically stores mock configuration, association, connector routing, cursor and pending report. This is explicitly a mock AI application. Replace the projection and commit path with your application's validated idempotent apply and durable transaction/recovery path. Commit the **actual AI configuration and cursor** together before ACK, generate your own stable revision, and retain the pending report until acceptance. Apply success must mean configuration survives a crash. Preserve strict validation, TLS identity, no redirects, bounded backoff and polling fallback in your language.

On certificate rotation, start a fresh TLS client with the newly enrolled certificate/key, refresh association, and recover with a snapshot if its version changed. Never ACK under an old association. Log sanitized status/codes and necessary correlation IDs only; exclude credentials, bootstrap material, signed media URLs and tenant configuration.

The example and mocks prove only their recorded protocol scope. They do not prove external AI rollout, model/inference behavior, live MQTT, connector qualification, or native mobile acceptance.

Sources: [wire schema/validation](../libs/contracts/src/ai-wakeup-v1.ts), [HTTPS association/report binding](../services/api-gateway/src/api/topology/ai-sync.service.ts), [cursor/report ordering](../services/topology/src/services/ai-sync-report.service.ts), [publisher ACK](../services/topology/src/services/topology-sync-notice.ts).
