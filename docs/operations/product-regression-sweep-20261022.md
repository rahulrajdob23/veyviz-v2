# Product regression sweep — 22 October 2026

The reproduced site-creation failure is a real staging defect. A separate,
read-only source sweep found **11 additional actionable source mismatches across
eight product areas**. These additional findings have not been reproduced in the
current staging runtime. This report does not claim that every feature, actor or
tenant fails, or that the product has passed full runtime acceptance.

The human requested this sweep separately from active implementation. It used
`agent-orchestrator`, one Sol 6.1 MEDIUM complementary source explorer and the
coordinating chat's existing disjoint authorization explorer. Neither audit worker
changed application code, permissions, browser state, runtime or deployment.
Root retains Cloud/Helm/phone effects; the coordinating chat retains the active
site/header/timezone source and its browser tabs. No new fixes were silently added
to that release.

## Affected actions and evidence level

| ID | Area/action | Finding | Evidence |
|---|---|---|---|
| SITE | Inventory: create a site with reporting time | Second owner permission check loses creation intent and rejects the new ID | Reproduced staging 403 in realmtesting; narrow source correction saved; deployment and successful UI readback pending |
| AUTH-01 | Inventory: create a zone | Gateway does not resolve supplied floorId to the authorized parent site | Source-demonstrated, scoped actor condition |
| AUTH-02 | Forensics: cancel/retry search | Exact scoped routes are missing before the existing owner check | Source-demonstrated, scoped actor condition |
| AUTH-03 | Recordings: delete | Exact scoped delete route is missing before the existing camera check | Source-demonstrated, scoped actor condition; no destructive test authorized by this audit |
| AUTH-04 | LPR: open visit snapshot | Private snapshot route lacks matching scoped admission | Source-demonstrated, scoped actor condition |
| AUTH-05 | Reports: history/download/refresh | Saved-artifact routes lack matching scoped admission | Source-demonstrated, scoped actor condition |
| S01 | Inventory: edit camera | Reconstructing registry ID can upsert a different row | Source-demonstrated for non-derived IDs or identity-component changes |
| S02 | Inventory: rename camera | Omitted fields clear labels and default permitted to true | Source-demonstrated; no unsupported authorization-bypass claim |
| S03 | Inventory: edit unassigned camera | Form automatically chooses first zone, then persists it | Source-demonstrated when the floor has zones |
| S04 | Watchlist: clear notes | Explicit clearing becomes omission; owner preserves old notes | Source-demonstrated |
| S05 | Analytics: switch entity/range | Older responses can overwrite newer panel state | Source-demonstrated conditional on response ordering |
| S06 | Settings: rejected recipient save | Rejected optimistic values remain visible and enter the next full PUT | Source-demonstrated; current routing-change exclusion remains |

## Why something that worked can stop working

The site chronology is established by bounded source history, not guessed from
the current error:

1. `61bf7aa9` (17 September) added a second reporting-time permission check.
2. `42eb245c` (5 October) made IAM validate target existence before grants.
3. `32cbb94c` (11 October) added explicit site creation context in Gateway and IAM,
   but did not carry it into Topology's second check/client.

The resulting valid create request is treated as access to an already-existing
site. The narrow correction preserves checks for updates, foreign resources and
scoped actors. Source `2f5ea024260fd40d96e0a54704d769f722bdbb56` contains the correction;
isolated Topology source `39aedc38e50c383947cf8e3382a1b88666b806e6` preserves the
qualified parent `7577eaada` and its held archive exclusion.

The focused Topology/IAM Cloud build `5caec537-4e11-4e7f-b820-c963d0ba3c5d`
passed 100 Topology and 22 IAM assertions with zero skips. The retained original
result includes the passed creation-intent regression. This is qualification,
not successful site creation on the deployed application.

For several scoped-action findings, service contracts gained actions or private
resource URLs without matching Gateway admission entries. Global-admin tests can
miss these conditions. The detailed authorization report establishes exact
migration omissions for Forensics, LPR snapshots and saved Reports artifacts.

Some camera-edit and Analytics defects trace to the initial commit
`3ec1ec8e3`; no recent introducing change was established. Earlier success with a
different identity, payload, resource shape or timing cannot establish that these
specific cases worked before. A single common recent cause is not supported.

## Coverage and next assertions

The two reports cover Inventory sites/floors/zones/cameras, Drawing/rules,
Alerts/inbox, Live, Recordings, Analytics/people counting, LPR, Forensics,
Watchlist, Reports, administration/onboarding/settings and mobile seams. Each
coverage row identifies what was inspected and what remains unobserved. Bounded
source inspection is not exhaustive route/role/media/provider verification.

Prioritize camera identity and unrelated saved-state changes, then Analytics
response binding. Bind each finding to the existing original journey oracle and
verify current source/image, real actor/scope, negative authorization cases and
independent saved-state readback before closure. Watchlist clear-notes requires a
controlled reversible case. Settings routing runtime changes remain excluded by
the current human instruction. No extra notifications or provider tests are
authorized or needed for this sweep.

The original L01–L26 label programme remains separate and open; these eleven
findings do not create eleven acceptance families or increase its completion
count. Site/header/timezone corrections and label releases continue under their
existing custody and evidence gates.

Detailed evidence:

- [Authorization/create-context audit](product-action-regression-audit-20261022.md): exact routes, owner checks, history, negative cases and coverage.
- [Complementary journey/contract audit](product-regression-complementary-source-20261022.md): six full call chains, concrete inputs, original-family mappings and runtime assertions.
- [Immediate site/header/timezone correction](site-create-workspace-timezone-20261022.md).
- Private original site 403/draft: `artifacts/site-create-20261022/realmtesting-save-403.json` and `realmtesting-form-after-failure.dom.txt`.
- Original focused qualification/results: `artifacts/operator-label-fixes-20261020/resume-20261022/site-create/topology-checks/`.
