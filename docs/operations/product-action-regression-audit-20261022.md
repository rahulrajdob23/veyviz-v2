# Product action regression audit — 22 October 2026

## Scope, ownership and evidence limits

Requested by the human after the real staging new-site failure. Root used
`agent-orchestrator` to assign a separate read-only Sol 6.1 MEDIUM authorization
audit (`product_action_regression_audit`). It changed no source, browser state,
permissions, Git state, Cloud jobs or runtime. The existing release owner retains
all deployment effects. Its complementary journey/validation/display audit is
separate; no duplicate authorization investigation or automatic release expansion.

**One globally authorized site-creation failure was reproduced in staging. Five
additional scoped-user contract defects were confirmed in source. Their current
staging impact has not been demonstrated. This is not a claim that every feature,
user or tenant is broken, nor a complete end-to-end product certification.**

The site failure and current correction are documented in
[the immediate correction record](site-create-workspace-timezone-20261022.md).
Source correction `2f5ea024260fd40d96e0a54704d769f722bdbb56` is pushed. The narrow
Topology variant `39aedc38e50c383947cf8e3382a1b88666b806e6` preserves the qualified
`7577eaada` parent and its held archive exclusion. Neither source saving nor packet
preparation establishes Cloud qualification, deployment or acceptance.

## What repeats and why the basic version could appear to work

The Gateway first decides whether a request may reach a service. Some operations
now use an opaque resource ID: the owning service must resolve that resource and
check the user's current site/camera permission. The Gateway has an explicit list
of routes permitted to reach that owner check. The list has not consistently
followed additions to those service contracts.

A globally permitted administrator can pass the first check, hiding a missing
scoped route during ordinary testing. A user whose permission covers only one site
or camera can be stopped before the owner receives the request. The new-site
failure is different: an additional owner check loses creation intent and treats
the new ID as an existing resource. A valid global grant is then insufficient.

The audit established specific migration omissions below. It did not establish
that each current journey passed in an earlier deployed version. Earlier success
with a different actor, permission set or endpoint cannot prove that history.

### Reproduced site failure: exact source chronology

- `61bf7aa95945936c0d609f75e3c3409a1763562b` (17 September 2026,
  22:23 IST) added the reporting-time second IAM check and `hasSiteWritePermission`.
  Previously, Topology performed internal authentication/body validation and then
  called `sites.upsert` directly.
- `42eb245cdc9f2bb7e70ba19b4dd2b7fbc597734a` (5 October 2026,
  14:09 IST) made IAM validate topology references before evaluating bindings.
  A missing site therefore returned no permissions before global grants.
- `32cbb94c078dd59bbe97c87b88167a532c5c5dc4` (11 October 2026,
  13:11 IST) introduced Gateway `siteUpsert:true` and the restricted absent-site
  exception in IAM/reference validation. It did not update Topology's second check
  or IAM client to carry that new instruction.

The incompatibility was created across those changes, and the October 11 repair
was incomplete. September's code did not omit an already-existing flag: the flag
arrived later. This establishes source chronology, not each commit's deployment
date or the exact historical build the human previously used.

## Confirmed additional source defects

All five triggers assume the required authenticated role and a valid relevant
site/zone/camera permission, without a separate global or token grant.

### AUTH-01 — create a zone under an authorized floor

The inventory form posts `{floorId,name,bounds}` (`inventory/page.tsx:1892`);
the DTO uses `floorId` (`api-gateway/src/dto/common.ts:150`). The permission guard
ignores that parent when extracting scope (`permissions.guard.ts:502–546`), and
POST `/api/zones` lacks scoped admission (`:287–362`). Editing an existing zone
can resolve its path ID, but creating one cannot resolve the supplied floor.

**Correction:** resolve the floor through Topology to its current tenant-owned
site, then authorize `topology.zones.write` on that parent. An arbitrary scoped
binding is insufficient. Test authorized floor success, unknown/foreign floor
denial, supplied-site mismatch, site-A writer under site B, and missing permission.
No historical runtime regression was established for this seam.

### AUTH-02 — cancel or retry a Forensics search

Search creation has scoped owner admission; POST
`/api/forensics/searches/:id/cancel` and `/retry` do not
(`permissions.guard.ts:332–348`; `api/forensics/forensics.controller.ts:80,102`).
The UI supplies the search ID (`forensics-workspace.tsx:1913`). The owner already
calls `authorizeMutation` and checks the stored source camera against fresh
`forensics.searches.execute` authority
(`forensics.service.ts:614,636`; `forensics-owner.facade.ts:196`).

**Correction:** admit only those exact POST patterns to the existing scoped
owner check; retain signed principal forwarding and owner authorization. Test
outside-grant and revoked-grant denial, foreign tenant/principal denial, and legacy
retry restrictions. Commit `c658e307c` (4 October 2026) added these actions without
their scoped Gateway routes: a bounded contract-migration omission is established.

### AUTH-03 — delete a recording

DELETE `/api/recordings/:id` lacks scoped mutation admission
(`permissions.guard.ts:362–371`; `api/recordings/recordings.controller.ts:76`).
Gateway already resolves `recording.files.delete` allowed cameras, and the owner
receives them (`api-gateway/src/api/recordings/recordings.service.ts:192–211`;
`recordings/src/domains/recordings/recordings.service.ts:166–175`).

**Correction:** admit the exact DELETE recording route, retaining allowed-camera
resolution and the owner check. Test other-camera/foreign-tenant/ambiguous-ID
denial, viewer denial and revoked permission. Inspection did not establish a later
regression; the permission existed from the initial implementation.

### AUTH-04 — show an LPR visit picture

Visit list/detail has scoped admission, but GET
`/api/media/lpr/visits/:visitId/snapshot` does not
(`api/media/media.controller.ts:167`; `permissions.guard.ts:292–328`). Web now
uses that private proxy URL (`apps/web/lib/lnpr.ts:469`). Media already resolves
`analytics.lnpr.read` allowed cameras and forwards them to the LPR metadata owner
(`api-gateway/src/api/media/media.service.ts:204–234`).

**Correction:** add only this snapshot GET pattern to owner-checked scoped
admission. Test foreign visit, unauthorized entry/exit camera, forged query scope,
and revoked grant. Commit `149fd5523` (25 September 2026) added the private endpoint
and changed Web URLs without updating the guard: migration omission established.

### AUTH-05 — open Reports history, download or refresh a saved PDF

GET `/api/reports/history`, GET `/api/reports/:reportId/artifact`, and POST
`/api/reports/:reportId/artifact/refresh` lack scoped admission
(`api/reports/reports.controller.ts:277–306`; `permissions.guard.ts:287–371`).
History uses query `site`, while generic extraction reads `siteId`. Reports already
resolves the principal's camera authority and checks saved artifact scope
(`api-gateway/src/services/reports.service.ts:122–141`;
`reports/src/services/report-artifact-access.ts:7`).

**Correction:** admit only these owner-checked artifact routes. Keep recipient
configuration and delivery retry tenant-wide. Test artifact cameras outside the
grant, foreign/invalid legacy authority, injected `siteId`, and refresh preserving
saved authority. Commit `c658e307c` added the artifact routes without corresponding
scoped guard entries. No previously successful current-actor/runtime claim is made.

## Coverage and unresolved risks

| Product area | Authorization seam examined | Result and limit |
|---|---|---|
| Sites | Create, reporting-time owner check, archive/operator facts | Root's reproduced defect; no further global-admin analogue confirmed |
| Floors/agents | Register/delete contracts and parent references | No matching second-owner rejection; delete-by-agent parent resolution needs a separate check |
| Zones | Create/update/delete form, DTO, scope and owner | AUTH-01; relocation policy risk remains below |
| Cameras | Registration parent intent and graph; update/delete | Explicit new-camera context exists; no absent-target analogue confirmed |
| Drawings/rules/calibration | Revision actions and camera path | Camera supplies scope; no equivalent omission confirmed |
| Alerts | List/detail/delivery admission and forwarding | No new confirmed defect in examined boundaries |
| LPR | Visit reads/actions and private snapshot | AUTH-04 |
| Watchlist | Tenant-wide routes/selectors | Intentional tenant-wide contract; no scoped bypass proposed |
| Forensics | Start/status/cancel/retry and owner camera authority | AUTH-02 |
| Recordings | Read/delete/playback scope | AUTH-03 |
| Reports | Selectors, artifact authority, recipient/delivery boundaries | AUTH-05 |
| Service clients/settings | Registry configuration and principal separation | No site-create analogue; deep configuration audit not performed |
| Mobile | Read/media controllers and owner-checked scoped admission | Broader mobile admission differs from Web; no new installed-phone proof |

Zone update resolves the existing zone, but the owner accepts a replacement
`floorId`. Cross-site relocation needs an explicit policy and negative-test review;
this audit does not claim a runtime exploit or silently choose that policy.

## Completion and prevention

The authorization audit is complete as a finite source investigation. The
complementary audit, scoped staging reproductions, corrections and negative tests
remain separate work. No finding is closed by adding a permissive wildcard.

For each future action migration, retain one contract check that crosses the
Gateway and the owner's real authorization path with: global administrator,
authorized scoped user, unauthorized/foreign scoped user, revoked grant, and
creation of a previously nonexistent resource where applicable. Test the UI's
actual payload and route, not an invented body with extra scope fields. Existing
source tests must not replace current staging proof.

Tool limits: Archex/QMD readiness did not complete; exact RTK searches and original
source reads were used without index changes. Jev's single evaluation returned
401 (expired API key), so no Jev verdict is claimed. No local server tests ran.
