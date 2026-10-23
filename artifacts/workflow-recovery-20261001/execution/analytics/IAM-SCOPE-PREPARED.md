# Native IAM scope fixture — actual native12 PASS

Root serial native IAM/Topology builds completed, then actual runner exited0. Receipt: `iam-scope-real-owner-2026-10-02T15-40-35.619Z-0b07c3bf-8f90-4b2b-a665-e184d8634c07.json`; log: `iam-scope-native.log`. All twelve oracles below pass, including actual human BOTH-ID output, distinct client registry-only output and cold independent database read. No manufactured IAM response or external send. The scope limits below still apply; public A08 integration remains separate.

Root-only launch from `E:/vw/veyviz-mobile-app-v2` after affected native IAM and Topology builds are current:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/iam-scope-real-owner.cjs
```

Prerequisite: owned Mongo replica set at `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`. The runner accepts only that loopback host/port, creates a fresh UUID database, and never cleans up/drops data. It starts only loopback native TCP owners on dynamically selected ports. It needs no Redis, PostgreSQL, browser, external provider, Keycloak or identity credentials. Internal IAM and shared Topology tokens are separate fresh process-memory values; inherited token-file settings are cleared. Native authorization snapshot signing is explicitly disabled using its existing environment switch. No clock replacement is used.

`iam-scope-real-owner.cjs` uses native `IamController`, `IamService`, `TopologyCameraReferencesClient`, `AuthorizationSnapshotSigner`, and all five native IAM schemas: permission, role, role-permission, principal-binding and destroyed-principal. The actual Topology controller/domain/CamerasService read native Camera/Site records. Initial synthetic model records are declared business inputs in this isolated database; resolution responses are never manufactured. The custom role avoids built-in role defaults. The fresh destroyed-principal model is wired, but destruction/fencing lifecycle is outside this read proof.

The decisive requests omit `body.cameras`, matching the Gateway resolver path. IAM obtains the actual registry/camera/site descriptors via authenticated Topology TCP, then evaluates native Mongo bindings. The prepared oracle requires:

1. A site-bound human receives exactly camera A's distinct registry ID and canonical cameraId, excluding camera B and the owned foreign tenant.
2. A canonical-camera-bound human receives that same pair after native controller expansion.
3. A site-bound service client receives only A's registry ID, separately from the human contract.
4. An unbound principal, wrong permission, foreign tenant, and empty tenant return empty scopes.
5. Empty principal IDs return 400; using the shared Topology token as IAM token returns 403; using IAM token for Topology references returns 403.
6. The actual native any-scope permission read grants the site-bound user and excludes the unbound principal.
7. Recreated native IAM owner plus an independent Mongo connection reads identical persisted human scope and unchanged binding rows.

Each completed assertion is retained in a unique `iam-scope-real-owner-<timestamp>-<uuid>.json` with synthetic IDs, source/compiled file hashes, and bounded errors. Loaded source files must be no newer than their compiled counterparts before launch; missing/stale native constructors fail before acceptance. Failure receipts are retained rather than replaced. Startup/RPC/cleanup operations have deadlines. No unrelated tenant aggregate is logged.

For later A08 integration, the new artifact exports `startNativeIamScopeOwner({connection,topologyPort,tenantId,siteA,permissionId?,seed?})` without import-time network/database/environment mutation. It returns `port`, the five native models, fixture principal IDs, `resolveAllowed(...)`, `resolvePermissions(...)`, `rpc(...)`, and `close()`. The caller must supply a connected owned fixture database, real loopback Topology reference owner, explicit in-memory internal tokens, and signing disabled. `seed:true` writes the declared initial custom role and site bindings; `seed:false` performs native persisted reads without introducing fixture roles/bindings. A08 must use the returned actual RPC scope for each request; this helper supplies no fixed permission/camera success response. The raw `rpc` method exists for explicit negative token tests, not synthetic replies.

Proof limits: this is native internal authorization resolution from synthetic persisted role/binding inputs. It does not prove OIDC login, user lifecycle, machine mTLS, signed authorization-cache admission, policy-audit writes, live-reader security outbox behavior, or whole A08/public Gateway privacy acceptance. The unrelated IAM controller lifecycle providers and PolicyAudit mutation leaf throw if called; no lifecycle success is simulated. Standalone Topology wiring exercises only the registry reference read; scoped `sites.list`/`cameras.list` requires the caller's actual IAM authorization client and is not claimed here. That missing client caused the separate connected browser fixture preflight 500; it is a fixture dependency, not a Topology source defect.

Only syntax checks are authorized in worker preparation. Root owns all launches and will retain any first failing native receipt before repair/reproof.
