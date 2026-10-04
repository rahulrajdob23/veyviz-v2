# W05 native form retry and access scope

Run from the repository with the current reviewed build:

```powershell
$env:W05_EXPECTED_BUILD_ID=(Get-Content apps/web/.next/BUILD_ID -Raw).Trim()
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-form-connected.cjs
```

Requires owned Mongo51469, Redis51471, and free Gateway3001/Web3100. Current reviewed build is `48f2KkSWM-nEEIJr7ygqm`. Every invocation retains a unique receipt/trace/Web log and UUID tenant/database. Source/dist freshness and hashes are checked before and after. No cleanup of retained fixture datasets.

The real browser sends invalid image400, oversized request413, and corrected PNG201 through compiled Web/BFF, guarded Gateway and native Watchlist TCP/Mongo/Redis. Name, notes, image bytes and selected site context remain intact after refusal; corrected retry writes exactly one profile and an independent connection/context reopens it. A separate native Next HTTP request sends bounded owned JSON with chunked transfer and no Content-Length; it must receive explicit413 and leave owner rows unchanged. The modal aria-hides background controls, so the selected Site value is inspected with includeHidden while the real form remains accessible. The original failing locator receipt and before-fix browser remain retained.

Before the shared middleware repair, receipt `w05-form-connected-2026-10-02T20-14-13.512Z-57de7e9f-039a-4502-82f9-81617a62732e.json` proves22,369,992 browser bytes were truncated by Next's10MiB clone, returning400 instead of413. The original413 oracle stays unchanged. The new native build must include the reviewed20MiB admission and bounded21MiB clone headroom; driver hashes middleware/config and requires build freshness.

Actual native IAM roles/bindings and PermissionsResolverService enforce denial. A site-only binding cannot read tenant-wide Watchlist profiles through list/detail even with a site query; another tenant cannot retrieve the owned profile. Denied bodies contain no owned names or image data and owner rows remain identical. Profiles have no site ownership field: the selected site is UI context, and personal alert-policy scope is routing, not photo ownership.

Human bearer association and local E2E session/legal leaves are declared; no Keycloak/mTLS claim. Initial inventory/role/binding records are synthetic native-model inputs. Notifications are empty and external routes blocked. Native unconfigured storage persists validated data URLs; root's separate installed-SDK receipts cover missing object and signed-link expiry. No storage/inference/worker/deployment acceptance is invented here.

## Actual result and exact matrix mapping

`w05-form-connected-2026-10-02T20-24-48.679Z-f9fbb318-ea80-46f8-81c6-695e19b16faa.json` completed true; SHA256 `a5770fd63c595a133d72c2ba198d370e97802dbd8641cd20ccbf81ffe2ec5d83`. Five workflow checks pass. Native Next chunked20,971,567 bytes413; browser posts334 bytes400,22,369,992 bytes413,372 bytes201. Exactly two native create calls (invalid validation and corrected valid); exactly one retained person. Independent Mongo/context read agrees. Five actual site-only list/detail refusals403 and foreign-tenant404 preserve rows/no private image data. All33 directly loaded source/dist pairs plus native IAM helper pairs and six Web sources remain unchanged. Native owned resources closed, no cleanup errors.

| Saved W05 variant | Actual retained evidence |
| --- | --- |
| Invalid image and corrected retry | Current connected receipt invalid400, form/name/note/photo/context retained, corrected201 once/cold reopen; `w05-invalid-image-after-2026-10-02T18-47-36.147Z-9e0743fe-0d8f-489a-a9e6-13b42c82ec80.json` also proves invalid native update unchanged. |
| Oversized upload | Current connected known-length browser413 + unknown-length real Next HTTP chunked413 and unchanged rows; direct Gateway default20mb native receipt `w05-request-limit-native-2026-10-02T19-19-23.900Z-79005c33-1db9-4c21-9014-66322b30cd6b.json` stays valid. |
| Missing storage object | Root installed-SDK receipt `w05-storage-after-2026-10-02T19-30-54.594Z-056f5ed4-a66c-4535-87c7-fe4abb961f1b.json`: actual missing metadata404 gives unavailable/blank signed URL. |
| Signed-link expiry | Same root installed-SDK receipt: real short RSA-signed local object link expires403; independent cold owner renews exact object without row mutation. Controlled object API transport, not GCS/staging IAM. |
| Denied site/private bytes | Current connected actual IAM site-only binding has read permission only with siteB context; tenant-wide profile routes ignore site-selector spoofing and refuse403; foreign tenant404. Tenant-level profile contract remains explicit. |

Shared repair source is limited to middleware.ts (counted20MiB admission), next.config.mjs (bounded21MiB clone), middleware.spec.ts. Focused middleware/BFF2 suites30/30 pass in `w05-shared-admission-focused-after-session.log`; shared native Web build passed before actual run. Original startup/hidden-control and oversized400 failures remain immutable. No external messages or deployment.
