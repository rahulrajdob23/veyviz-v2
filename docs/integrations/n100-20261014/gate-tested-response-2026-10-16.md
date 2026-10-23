# Gate: tested Hub response — 16 October 2026

The Hub accepted simulated Gate counts, retained their history and generated a visible Gate alert. The agreed permanent setup is restored: counting enabled, “Gate person present” alert disabled. This is a Hub integration mock, not certification of real video inference or automatic phone notification delivery.

This update supersedes earlier pending-deployment and Gate-permission statuses. The existing [Counting, Watchlist and Forensics contracts](./product-response-and-mock-replication.md) remain the wider integration reference; this update does not claim fresh Watchlist or Forensics tests.

## Findings and corrections

| Reported item | Finding and current result |
| --- | --- |
| Gate `POST /api/live/ai-sessions` 503 | The Hub identity/control path needed correction. Staging revision 179 now returns 201 using authorization registry ID `kgf-studio-cam-04`, agent `kgf-studio`, and source alias `cam-04`. |
| Replay direct-AI 403 | Use the supported camera-access request below. Do not change the registry ID to the source alias, expand direct-AI permission, or assume all cameras use the same admission API. The corrected request returned 201 and the correct `replay-package/hd_ai` source path. |
| Gate result submission 403 discovered during mock | The service client had the general `topology.ai_rule_measurements.ingest` capability, but no IAM camera binding for Gate. With the administrator’s explicit approval, we added only that permission for client `n100-local-ai-gated-community` and camera `kgf-studio-cam-04`. The same request then passed authorization. This was a missing Hub administrative configuration; changing the AI payload could not fix it. |
| Calibration publication | Published v1 for counting, v2 for the temporary labelled alert test, then v3 to restore the agreed policy. The authenticated machine snapshot confirms current calibrationVersion 3 / projectionSeq 3. |
| Alert Type loading | The application loads the real Alert Type list. The temporary test used the existing `crowd_threshold_exceeded` type; the restored person-present rule has no Alert Type and is disabled. |
| KGF camera processed by N100 | The published Gate measurement configuration is available to N100 with canonical KGF camera identity. Fresh cross-agent result submission succeeded using N100’s own service-client certificate. Do not rename the camera’s agent to `n100-edge`. |
| Product-generated notice | The normal MQTT subscriber accepted three Product notices, with no rejected or duplicate notices. IDs include `77a13bcc-b315-415b-8455-f8ca496b1625`, `d36e8a37-72cc-4142-981f-5104c2681239`, and `2d39e23a-366c-445a-8322-1b75fca14cdb`. These are receiver receipts, not a claim that an AI-team person acknowledged the handoff. |

## Admission and source identity

Gate control topic:

```text
tenants/gated-community/agents/kgf-studio/cameras/cam-04/ai-sessions/control
```

The acknowledgement topic is its `/ack` sibling. The actual 201 response was correlated to session `c1afce15-1e96-439a-9d3e-c231b1b89ffc`, revision `1`, applied expiry `2026-10-16T16:50:30.000Z`, request `c0fbce32-595e-42d7-9d9b-fc413f6b2802`. The session was subsequently closed successfully.

The actual 201 plus the deployed acknowledgement-validation path establishes bridge acknowledgement and backend acceptance of that session/revision/expiry. An independent device-side ACK packet/signature trace was not retained; do not present a reconstructed packet as observed evidence.

For Replay, use the existing authenticated machine origin and its own client certificate:

```http
POST https://ingest-staging.veyviz.com/ingest-api/api/live/rtsp-access
Content-Type: application/json

{"agentId":"n100-edge","cameraId":"n100-edge-replay-package","variant":"hd_ai","protocol":"rtsp"}
```

Actual request `87fc5369-5ac0-4a13-b60b-9aeb3a3e3765` returned 201 with direct delivery and source alias `replay-package`. Use the issued URL and credentials unchanged. A separate OpenCV ticket-playback probe decoded no frames; its diagnostic logs were insufficient to determine why. That probe does not establish a publisher outage or successful direct-ticket playback.

The installed normal reader/bridge did supply an actual Gate HD_AI frame, 2960 × 1664, image SHA256 `8218c6af1d6a300c6d53c258ff0630cfece600bdad1a5d95c5c89e2727dea2cc`. Its whole field of view was compared with the saved SD calibration frame and the measurement mapping recorded. All five KGF readers were connected with fresh health and no reader errors at the final check; no authorized feed or parallel AI purpose was disabled.

## What the mock actually proved

The tests used the installed N100 allocator, its existing durable measurement queue, the normal mTLS result sender, and the actual staging endpoint. The successful tests explicitly used foreground delivery to isolate the Hub contract from the N100 background scheduler. They do not certify that scheduler or detector accuracy.

| Assertion | Actual evidence |
| --- | --- |
| Fresh count 1, then count 0 | Source `3c1f741673b74de883e4dce07db5e136`, events `measurement-3c1f741673b74de883e4dce07db5e136-4` and `…-5`: accepted/identical duplicate receipts without a stale/rejection reason; zero cleanup succeeded. |
| Alert-enabled count 1, then 0 | Events `measurement-3c1f741673b74de883e4dce07db5e136-6` and `…-7`: both HTTP 201 accepted without a rejection reason; both identical replay checks returned duplicate without a rejection reason; zero cleanup succeeded. |
| History display | Gate Camera / `cam-04` history displayed peak direct reading 1. The live-panel positive and zero were not separately captured as current-value screenshots; do not claim those screenshots exist. |
| Alert generated and displayed | The app displayed “Crowd threshold exceeded” for Gate Camera at 16 October 2026, 23:29:57 IST, one detection. Technical details link the original rule `rule_86cc8974-c4b3-45b6-9efa-af4c39cf24fc`, geometry `86cc8974-c4b3-45b6-9efa-af4c39cf24fc`, calibration v2. |
| Permanent settings restored | Published v3, confirmed by the machine snapshot: measurement/count binding enabled; current/history analytics enabled; original name “Gate person present”; enabled false; alertTypeKey null; site occupancy contribution remains false. |
| Failed-test evidence preserved | Earlier 403 events `…-0` and `…-1` remain quarantined, unchanged. Successful tests checked their exact stored hashes before and afterward. They were not deleted, relabelled or counted as passes. |

The alert’s Delivery section said “No delivery configured.” Alert creation/display passed; email, webhook, FCM and physical phone delivery are not established by this test.

## Replicate the working contract

1. Read the current authorized published snapshot with measurement configuration enabled. The snapshot envelope has no top-level `tenantId`; validate the tenant and camera identities in the published calibration/projection through the existing parser.
2. Use registry ID `kgf-studio-cam-04` for authorization and measurement submission. Retain source identity `kgf-studio` / `cam-04` for source paths and control topics. Camera authorization and business-rule configuration remain administrator-owned.
3. Consume the current published projection, binding IDs, revisions and hashes. The temporary v2 rule is withdrawn; do not replay it as current operating configuration. Current v3 keeps counting on and the person-present alert off.
4. Submit one canonical frame to `/api/topology/measurement-frames/v2`. Use the existing durable allocator’s source instance, increasing sequence and stable event/idempotency key. Let it create the initial source row; do not hand-create rows or reset sequences.
5. For a synthetic contract check, send occupancy 1 and then 0 using fresh timestamps and the same authorized binding. Inspect the returned outcome and reason. HTTP 201 with `stale_replay` is not proof of a current count. Resending identical bytes with the same event ID must return the corresponding duplicate result.
6. Preserve the 30-second freshness requirement and normal retry policy. A separate diagnostic mock may drive the existing sender directly, as ours did; that must not be described as unattended inference/scheduler proof.
7. An alert requires an administrator-approved enabled rule and Alert Type. N100 sends measurements with current published rule targets; it does not decide to enable Gate alerts, disable Floor Entrance feeds, or limit a camera to one AI purpose.

## Remaining N100 work and honest readiness boundary

The Hub mock path above is proved. Real unattended Gate AI counting is not yet proved: Gate’s processing slot reported `qsv_decode_unproved` while the two other decode slots were ready. A separate read observed Product AI restart count 93 and a changed process ID. The underlying cause is not yet isolated, so this is not assigned to an AI-team configuration mistake or called a detector-accuracy failure.

Keep authorized feeds available. Diagnose the N100 processor’s actual startup/decode failure and verify fresh real observations, supported ticket playback, and unattended delivery before declaring live Gate AI ready. The existing normal bridge frame and healthy readers are useful source evidence; they do not substitute for that final inference proof.

## Retained evidence

Repository-relative evidence root: `artifacts/n100-client-release-20261014/ai-admission-fix-20261016/`.

- `gate-admission/gate-after179.actual.json` and `gate-c1afce15-authorization-correlation.read-only.actual.json` — actual admission and qualified correlation boundary.
- `gate-admission/replay-after179.actual.json` — corrected Replay source path and unproved OpenCV decoding.
- `gate-admission/mock-count-foreground.actual.json` — successful count mock.
- `gate-admission/mock-alert-foreground-r3.actual.json` — successful alert-rule measurement mock and zero cleanup.
- `gate-browser/gate-alert-detail.actual.txt`, `gate-alert-technical.actual.txt`, and corresponding PNGs — actual visible alert, rule and calibration.
- `gate-browser/gate-restored-v3.actual.txt` and PNG — restored application settings.
- `n100-installation/read-machine-snapshot-shape.actual.json`, `read-contract-notice-status.actual.json`, `inspect-reader-bridge-health.actual.json` — final projection, normal notices and five connected readers.

Deployment scope and rollback: staging only; canonical digest-pinned Helm release 179, including the four affected service images and Topology configuration correction. Configuration metadata repair retained existing contents. Reuse the qualified pinned inputs and canonical staging deploy entry point for a narrow redeploy; do not repeat historical failed checker jobs or restore obsolete camera identities.
