# AI worker sync: mock proof and staging setup

## What is verified now

The mock proves that a saved topology snapshot produces an MQTT wake containing only a small change notice; the publisher requires the bridge to acknowledge the same notice ID; a failed or partial publish can be retried with stable IDs; the worker then reads configuration over HTTPS; and an expired cursor causes a new snapshot before polling resumes. The mock uses the real Topology snapshot/change owner with mocked HTTP and MQTT responses.

It does **not** prove that a real AI worker, staging MQTT broker, certificate, or camera is connected. Staging's topology MQTT wake is disabled. The HTTPS topology snapshot/change endpoints, calibration-readiness endpoint, and AI rule-measurement endpoint are separate Hub APIs. Alert Type, severity, and notification recipients stay in Hub; an AI worker must not choose them.

## Staging prerequisites

For HTTPS topology sync and its reports, an administrator must have:

1. A deployed Hub version that includes this sync implementation.
2. An active service-client certificate for the correct tenant with **Topology sync** (`topology.sync.read`).
3. **Calibration readiness** (`topology.calibration_readiness.write`) only if the worker will post readiness reports.
4. A worker that can make outbound HTTPS requests to Hub.

HTTPS snapshot/change access and applied reports do not require the separate AI job permission or an AI job assignment. Readiness reports require their own capability. A service-client identity, tenant, and report binding must still match; missing capability or mismatched tenant/client is refused. Topology checks cursor freshness and rejects stale/conflicting reports.

MQTT wake and AI job claiming are separate. MQTT requires an authorized AI runtime association and must be enabled through the normal deployment workflow; it is not required for HTTPS sync or reports. Do not try to enable it from the service-client screen.

Without those items, use the mock below and treat any staging state as unverified. Do not use an AI job assignment or guessed capability ID as a workaround.

## Mock verification on a developer checkout

From the repository root, run:

```powershell
pnpm --filter @veyviz/runtime-config-controller run build
pnpm --filter @veyviz/contracts run build
pnpm --filter @veyviz/topology run build
node --experimental-test-isolation=none --test services/runtime-config-controller/test/ai-sync.mock-e2e.test.mjs
```

Expected result: 3 passing tests. They check the real topology snapshot/change owner, cursor-expiry recovery, matching publication acknowledgement, and retry of partial multi-worker publication. All HTTP and MQTT exchanges are mocked; these commands send nothing to staging.

To run the controller's full mock suite in a Windows environment where Node's default test isolation cannot spawn child processes, use:

```powershell
pnpm --filter @veyviz/contracts run build
pnpm --filter @veyviz/topology run build
pnpm --filter @veyviz/runtime-config run build
pnpm --filter @veyviz/runtime-config-controller run build
pnpm --filter @veyviz/runtime-config-controller exec node --experimental-test-isolation=none --test test/*.test.mjs
```

The expected full-suite result is 160 passing tests. Neither command is a live connection test.

## Click-by-click: prepare an HTTPS service client

These steps configure least-privilege Hub access. They do not enable staging MQTT wake or create an AI job assignment.

1. Open `https://staging.veyviz.com` and sign in with an administrator account for **Gated Community**.
2. Check the tenant shown in the top bar. If it is not **Gated Community**, open the tenant selector and choose **Gated Community**.
3. In the left navigation, click **Settings**, then **Service clients**. The direct page is `https://staging.veyviz.com/en/settings/service-clients`.
4. Click **Add service client**.
5. Fill **Client ID** with the worker's stable ID, **Name shown in Veyviz**, purpose/description, vendor, owner, contact email, and environment **Testing**.
6. Under **What it is allowed to do**, select **Topology sync**. Select **Calibration readiness** only if this worker will post an AI sync readiness report or camera calibration readiness. Select **AI rule measurements ingest** only if it will send rule measurement events.
7. Set **Permission set** to **Scoped runtime bundle v2**. Leave unrelated capabilities unchecked.
8. Click **Register service-client**. Confirm the new client appears in the list with the expected ID and permissions.
9. Click the new client's name to open its details. Click **Issue bootstrap token**, then **Issue token**. Keep the short default expiry. Download the resulting bootstrap bundle and place it in the worker's protected credential store; it is one-time material and must not go in chat, source control, or ordinary logs.
10. Complete certificate enrollment from the worker. Return to the service-client details and confirm its certificate inventory shows an active certificate.
11. Configure the worker with the Hub HTTPS base URL and tenant identity. Request `GET /api/topology/ai-sync/association` and save its tenant ID, service-client ID, and association version. Hub owns this version; do not increment or reuse an older value. Refresh it after a capability or client access change.
12. Request `GET /api/topology/snapshot`; store `data.nextCursor` only after the snapshot has been applied.
13. Request `GET /api/topology/changes?after=<saved-cursor>&limit=100`. Apply each change idempotently, then persist the returned `data.nextCursor`. If Hub returns the cursor-expired response (HTTP 410), discard that cursor, fetch a fresh snapshot, apply it, and resume from its new cursor.
14. After applying a topology revision, post its revision and cursor to `POST /api/topology/ai-sync/applied`, including the current server-issued association version and matching tenant/service-client IDs. This uses **Topology sync**. If **Calibration readiness** was selected, post the worker readiness report to `POST /api/topology/ai-sync/readiness` with the same current association version; this uses its separate readiness capability. Hub rejects changed or stale association versions before recording the report. Camera calibration reports use `POST /api/topology/calibration-readiness`. If **AI rule measurements ingest** was selected, send supported rule events to `POST /api/topology/ai-rule-measurements`.
15. On the service-client page, inspect the latest delivery information if shown. That status concerns configured integration/webhook delivery; it does not prove MQTT wake delivery or that an AI worker applied a configuration revision.

## What MQTT does

MQTT only tells the assigned worker that state may have changed. The notice contains tenant/connector/service-client routing, association revision, expiry, and notice ID; it contains no camera configuration, rules, credentials, or event facts. After a valid notice, the worker reads the authoritative snapshot or changes over HTTPS. Polling remains the recovery path if no wake arrives.

Hub's publisher waits for the bridge's `accepted: true` response and matching `noticeId`. A generic HTTP 200 is not accepted as proof. If publication fails, the upstream snapshot projection stays unacknowledged and can be replayed safely.

## Separate AI job assignment

The **Topology sync** service-client capability authorizes configuration reads and applied-revision reports. **Calibration readiness** authorizes readiness reports. Neither grants AI job claiming. AI job claiming requires the separate `ai.jobs.execute` capability and a validated AI job assignment; it is not needed to configure or report HTTPS topology sync.
