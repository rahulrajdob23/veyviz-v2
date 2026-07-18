# Mobile v1 Security And Tenant-Crossing Matrix

Status: `BLOCKED`. The matrix defines the required proof; no live result is implied.

## Test Matrix

Use separate operator accounts for each role. Do not use a browser-only route as mobile proof.

| ID | Actor | Source tenant | Target | Expected security result | Current evidence |
| --- | --- | --- | --- | --- | --- |
| T1 | Admin | KGF | KGF site, camera, alert, recording, audit | Allowed only for assigned KGF scope; protected actions are audited. | `NOT_RUN` |
| T2 | Viewer | KGF | KGF site, camera, alert, recording | Read-only allowed only for assigned KGF scope; admin actions denied. | `NOT_RUN` |
| T3 | Admin | Pukalakkatt | Pukalakkatt site, camera, alert, recording, audit | Allowed only for assigned Pukalakkatt scope; protected actions are audited. | `NOT_RUN` |
| T4 | Viewer | Pukalakkatt | Pukalakkatt site, camera, alert, recording | Read-only allowed only for assigned Pukalakkatt scope; admin actions denied. | `NOT_RUN` |
| T5 | Admin | KGF | Pukalakkatt site/camera/alert/recording/export/WHEP | Denied by server-side tenant and resource authorization; no data or media reference returned. | `NOT_RUN` |
| T6 | Viewer | KGF | Pukalakkatt site/camera/alert/recording/export/WHEP | Denied by server-side tenant and resource authorization; no data or media reference returned. | `NOT_RUN` |
| T7 | Admin | Pukalakkatt | KGF site/camera/alert/recording/export/WHEP | Denied by server-side tenant and resource authorization; no data or media reference returned. | `NOT_RUN` |
| T8 | Viewer | Pukalakkatt | KGF site/camera/alert/recording/export/WHEP | Denied by server-side tenant and resource authorization; no data or media reference returned. | `NOT_RUN` |
| T9 | Any allowed user | Either | Push registration and delivery | Device is bound to the authenticated user and tenant; revoked/unregistered device receives nothing. | `BLOCKED` |
| T10 | Any allowed user | Either | Export download/share | Export remains permissioned; no token, signed URL, bucket/object reference, or private file path enters app state or logs. | `BLOCKED` |
| T11 | Any allowed user | Either | Deep link from push | App re-authenticates and re-checks tenant/resource permission before navigation. | `BLOCKED` |
| T12 | Any allowed user | Either | Expired or wrong-camera WHEP token | Playback is denied and native session cleanup completes. | `BLOCKED` |

## Acceptance Record

For every executed row, capture:

```text
matrixId:
environment:
tenantAlias:
role:
device:
appBuild:
backendRevision:
timestamp:
result: passed|failed|blocked
requestIds: redacted-only
auditIds: redacted-only
artifactRef: artifact:artifacts/mobile-v1/<area>/...
redactions: authorization, tokens, private media, raw identifiers
```

The result is `PASS` only when the positive path, the denial path, and the expected audit readback are all present. A client-side hidden button, a local mock, or a `401/403` observed without proving the target resource was not returned is insufficient.

## No-Go Conditions

- Any KGF data is visible to a Pukalakkatt actor, or the reverse.
- A viewer can perform an admin-only action.
- A denied response includes media, storage, stream, provider, or raw plate material.
- Push reaches the wrong tenant, user, device, revoked device, or stale session.
- A deep link navigates before authentication and permission re-check.
- Export or playback succeeds after tenant, resource, session, or token denial.
- Audit write/readback is missing for a protected action or denial that requires audit.

This matrix stays `BLOCKED` until the immutable-backend reconciliation is resolved and safe live evidence is attached.
