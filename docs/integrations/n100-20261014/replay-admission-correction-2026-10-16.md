# N100 replay admission correction — 16 October 2026

**Observed staging result, 16 October 15:28 UTC:** the canonical request below
returned HTTP201, but its ticket and URL paths contained
`n100-edge-replay-package` instead of source alias `replay-package`. Path
validation refused decoding; this is not a video pass. Request
`36ed9df0-94c2-47c6-90e4-5ac2d18b3857`; safe evidence:
`artifacts/n100-client-release-20261014/ai-admission-fix-20261016/gate-admission/replay-instrumented.actual.json`.
The known Gateway alias fix remains undeployed. No policy or permissions changed.

`/rtsp-access` can return direct or cloud delivery. This old Gateway returned
`direct`; that alone does not prove which authoritative policy is current.
Recheck the authority and exact issued route after release. Preserve the admin's
mode; do not switch modes or widen IAM to satisfy this test.

AI team: request RTSP access through the service-client mTLS ingress:

```http
POST https://ingest-staging.veyviz.com/ingest-api/api/live/rtsp-access
Content-Type: application/json
```

```json
{"agentId":"n100-edge","cameraId":"n100-edge-replay-package","variant":"hd_ai","protocol":"rtsp"}
```

Use the existing service certificate and its active permissions. This is the read contract for the current cloud mode; do not call direct `ai-sessions` for this cloud feed, add permissions, or switch its mode. Use the access response according to the existing RTSP adapter contract.

Use the canonical camera ID for authorization. PermissionsGuard scopes the supplied camera ID before Live alias matching, so a source-alias request is not robust for camera-scoped IAM. After Gateway commit `320fe8add` is deployed with its qualified image digest prefix `c749e5`, Live normalizes the authorized canonical ID to source alias `replay-package` for the media wire/path. Do not widen IAM. Current revision 177 has the older Gateway and may require that release before canonical cloud access resolves the correct media alias. This is source contract evidence, not a diagnosis of an observed HTTP 403, and has **not yet been qualified by receiving frames**. Delivery of this note does not activate application configuration or establish media readiness.

Keep worker association and camera source identity distinct. The N100 worker association may remain `n100-edge` while processing a KGF source. Association reports use `n100-edge`; measurement payloads for the KGF camera identify the actual source as `agentId: "kgf-studio"`, `cameraId: "cam-04"`. Do not replace those source IDs with the worker association. The replay authorization request identifies `n100-edge` / `n100-edge-replay-package`; the underlying source camera remains `replay-package`.

Preserve all parallel feeds and their existing assignments. Apply this request correction only to the intended replay adapter when performing the AI team's normal integration work.

The Gate source-identity fix is committed as `320fe8add` and reviewed, but is not deployed as of this handoff. After that fix is actually deployed, create a new Gate session with a fresh UUID idempotency key. If an existing legacy target returns HTTP 409 with `recreate-required`, create with a fresh key. Do not change an old lease's binding or repeat the unchanged request in a retry loop. Close and revoke requests for stored sessions retain their original binding. These session instructions do not change the cloud replay RTSP request above or establish that the Gate fix is deployed.

Reference: [AI service blocker review](ai-service-blocker-review-2026-10-16.md). This handoff conveys the correction only; the Hub fix and actual frame qualification remain separate work.


Revision 2 supersedes the earlier source-alias replay request. Effective after the specified Gateway deployment; delivery performs no runtime activation.
