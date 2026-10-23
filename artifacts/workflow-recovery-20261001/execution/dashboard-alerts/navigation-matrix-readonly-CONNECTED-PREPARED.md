# DA02/DA03 local consumer reproof

Run only after the root's reviewed Web build and after port 3001/3100 browser owners close:

```powershell
$env:NAVIGATION_EXPECTED_BUILD_ID = (Get-Content -LiteralPath 'apps/web/.next/BUILD_ID' -Raw).Trim()
rtk proxy node artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-connected.cjs
```

The explicit build ID is checked against the installed bundle; both consumer source files and dictionaries must predate that build. Native service source/dist pairs are checked for freshness, hashed before launch, and checked unchanged afterwards. Root owns execution/build serialization. No deployment is required for this local reproof; it cannot establish new staging behavior.

The runner uses loopback Web 3100, guarded Gateway 3001, dynamic native Topology/Alerts/Analytics TCP owners, authenticated native Runtime Config HTTP policy reads on verified-free 4012, and a unique Mongo database under the existing replica set on 51469. Runtime Config's real Mongo authority has no policy rows in this isolated fixture; its actual native controller/HTTP read returns that state. The process-only allowlisted hostname alias resolves to this loopback server; product allowlists/token validation remain active. No Kubernetes reconciliation or policy publication is invoked. Initial site/floor/camera/type and 26 incident/detection rows use actual native models and are explicitly synthetic read fixtures. Their creation is not detector or lifecycle acceptance. Native Alerts list/stats and Analytics infrastructure queries are executed; Gateway infrastructure merges actual Alerts owner stats. No product HTTP response, summary or persistence result is fulfilled or manufactured.

Human authentication uses the existing native local E2E session. Gateway and Topology permission resolvers are declared controlled, tenant/principal/camera-scoped leaves. Real controllers, RolesGuard, PermissionsGuard, schemas and ProblemDetailsFilter remain in the path. This is not Keycloak/native IAM/machine authorization proof. Unused mutation/provider dependencies refuse calls. Browser non-read business API requests and external origins are blocked. No real messages, media, inference, publication or other-tenant mutation is exercised.

Five decisive workflow groups retain DA02/DA03 oracles:

1. Cold incoming site/camera/category/severity/type/range/sort/page scope uses native incident reads, displays its actual site name while global context remains independent, and survives reload.
2. Unknown URL site stays unchanged and explicit; actual local site selection changes list scope while preserving severity; Back/Forward restores each scope.
3. Actual Analytics site/floor/category controls lead through the natural localized Open Alerts link with explicit incidents/detection-event-time/from/to. Its chosen scope overrides conflicting remembered Alerts state. The visible hint denies aggregate/list count equivalence; no count-denominator matching claim is made.
4. Actual Reset clears URL/memory; Analytics/Alerts sidebar return and reload keep it cleared.
5. Cold Arabic 390px browser retains an unavailable site ID and exposes the localized natural Analytics action.

Each native endpoint is preflighted before browser launch. Native Date remains unchanged. A separate final Mongo connection reads the original Alerts/incidents and requires deep equality. Each run creates unique JSON/Web logs/trace paths without overwriting the original staging/failure receipts. All started children, clients, Nest owners and connections are closed; the owned dataset is retained.

The existing `apps/web/tests/e2e/alerts-url-state.spec.ts` has separate focused mocked UI regressions. Those tests do not establish owner integration or replace this connected receipt. The original nine staging observations remain under the earlier navigation receipt and do not prove these unreleased source changes.

Initial connected failures are retained unchanged: `19-05-12.613Z-fcfcfabd-4a5c-4bb2-9df0-5b4b3562a440` stopped on omitted synthetic Zone bounds; `19-05-59.166Z-79738de1-93c7-4da4-921b-7d12d900f994` stopped on the missing authenticated Runtime Config policy-read dependency. Before each fixture change the driver was copied intact to a unique `before-*` file. No browser or product oracle was weakened. Runtime Config compiled source freshness must pass before the next run.
