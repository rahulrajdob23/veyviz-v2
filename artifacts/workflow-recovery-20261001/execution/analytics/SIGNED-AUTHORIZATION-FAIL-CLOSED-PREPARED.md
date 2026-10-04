# Signed authorization verification / unhealthy stream / IAM outage

Parent serial launch only, from `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/signed-authorization-fail-closed-connected-owner.cjs
```

Requires existing Mongo51469, actual unavailable Redis51471, workspace dependencies/fresh compiled IAM/Topology/Analytics/Gateway/shared/contracts, and retained camera input `execution/reports/r3-r4-real-owner.json`. Runtime first probes only loopback51471 and requires native ECONNREFUSED; if Redis became available, it refuses rather than disconnecting/mutating that service. No PostgreSQL, engine startup, deployment or external provider send.

Actual native Topology frame/draft/publication/readiness/configuration and Analytics count writes produce independent counts A/siteA7, A/siteB29, B/siteC83. Current native Analytics requires its existing default database; fresh UUID tenant namespaces isolate tenant rows, retained without cleanup. Native role/permission/binding initial records and human identity middleware are synthetic inputs. Global permission keys use insert-only definitions preserving existing rows and are separately cold-compared. No completed rows or successful owner responses are manufactured.

The new runner locally constructs the real IAM service/controller, native TopologyCameraReferencesClient, native AuthorizationSnapshotSigner and actual IAM HttpRpcExceptionFilter using the already proven constructor pattern. The frozen unsigned IAM helper is neither modified nor invoked; its static hash remains provenance. Snapshot caching/signing is enabled with a process-generated96-character secret (>32bytes), separate ephemeral IAM/Topology tokens, and secret-file precedence cleared in process only. No secret, signing key, token envelope, raw session ID or snapshot signature is retained: passive receipt-only copies retain verification boolean/context metadata and omit signature/sessionId/opaque snapshot token material while actual native verification receives the original response unaltered. No actual source response is substituted.

Gateway uses actual PermissionsResolverService, RolesGuard, PermissionsGuard, Tenant, controller/service and ProblemDetailsFilter. Synthetic users have a fixed per-principal sid and numeric raw.session_version, causing the actual guard to pass cache identity. Admin bypass/bootstrap is disabled. The real IamAuthorizationRevocationSubscriber is constructed against redis://127.0.0.1:51471 and its original onModuleInit runs. A native Redis error and actual stream/cache health are recorded; no fixture calls a health setter or fabricates a revocation. Its original lifecycle destructor closes only the owned subscriber client. Local policy-audit recording is an explicit leaf and proves no durable policy-audit handoff.

Six HTTP observations and13 planned checks (3 publication setup,6 response/privacy,4 signed/cache/authority controls):

1. Two identical viewerA/siteA GET requests each contact actual IAM and return native count7. Both native permission snapshots must be present and accepted by the original verifyAndStore with sid/sessionVersion1. Passive wrapper records the original returned permission list and original entry counts only.
2. Actual foreign tenant/site404, unbound principal403 and wrong-site scope403 retain native signed permission decisions and reveal no protected owner metadata. No synthetic arrays replace IAM outputs.
3. Actual unhealthy native revocation stream and cache remain false for every request. Native lookup rejects revocation_stream_unhealthy; native verifyAndStore verifies the signature but stores no cache entry. No cache hit/stale result is permitted.
4. Close the owned IAM transport/server (and only its related native clients), retaining the same Gateway resolver/cache object and same viewer session/request. Its actual native proxy attempts reconnection: response must503 IAM_UNAVAILABLE, with no protected facts, rather than using previously allowed authorization. Native outage retries remain bounded by the product implementation and HTTP deadline.
5. Independent cold Topology/Analytics/IAM permission-role-binding rows remain exactly unchanged after all requests.

The Analytics principal-camera-scope resolver does not pass cache identity. Both successful HTTP requests must separately call native iam.allowed_cameras.resolve without authorizationContext/signed snapshot and receive independently expected saved registry plus canonical IDs. This proves actual uncached camera grants and does NOT claim cached camera authorization.

Real wall clock is used for HTTP/signature freshness; named fixture Date override is limited to owner input writes. No host clock changes. True healthy cache hit, Redis revocation event application/cursor resume, live human session/OIDC, mTLS, socket/fanout/provider and full security-family acceptance remain unproven. Redis is unavailable by premise, so these are explicit limits, not fabricated successful cache/revocation behavior. The IAM stop is an owned local fault seam, not deployment/service mutation.

All199 reviewed A08 pin records remain unchanged (99 owner/bootstrap source/dist pairs,86 support records,12 IAM source/dist pairs plus2 frozen provenance helpers). Exact hash/freshness guards run before/after; no unrelated Drawing/Web records or blind repins are added. Dynamic loopback owner ports, bounded startup/Redis error wait/native IAM retry/HTTP,180s watchdog,120 passive RPC-output cap, unique immutable timestamp/UUID receipt, owned-client cleanup and retained UUID namespaces bound execution. Worker validation is parser/hash/freshness inspection only: no tests/builds/runtime/services were launched.
