# Track F (mobile-v2 held server work) — implementation plan

Date: 2026-07-29. Spec: `docs/superpowers/specs/2026-07-29-mobile-v2-server-unblocks-design.md`.
Branch: `codex/web-simplification-v1` in `worktrees/web-simplify`.

## Goal

Land the tonight-eligible server sides of the mobile-v2 held work as pure source commits:
F3 (plates empty at all-sites scope), F1 server/label part (tenant display label reaches the
gateway pod; `/me` returns it), F4 (LNPR snapshot media route with the 403/404 truth split),
F5 phase 1 (`byType` facet + previous-window aggregate, additive) — and replace F2/F6 with a
wire-capture verification because **both are already implemented on this branch as specced**
(re-verified against source: `projection.ts:131` uses `timestampField` for alert `occurredAt`;
`projectedAlertSchema` carries optional `floorName`/`zoneName` at `contracts.ts:435,437` and
`projectAlert` reads them at `projection.ts:127-130`). **Updated 2026-07-30 by Product Owner decision:** F9 is decided and now ready (T6 — the
switches filter, severity does not); F1's role/siteCount half is approved and now ready (T7);
F8 is accepted as-is and recorded in T8 rather than left uncovered. F7/F10/F11/F12 remain
deferred (`ready:false`), including F12 despite the spec's Sequencing section listing it
tonight-eligible — the track scope overrides the spec here.

## Constraints (binding)

- **No deploy, no cloud mutation, no image push, no terraform apply, no kubectl mutation.**
  Release verdict is `NOT_READY`. Source and docs only.
- `mobile.v1.p0` and internal-RPC contracts are **strictly additive**. New/renamed cross-service
  command ⇒ `pnpm run contracts:catalog` regen and `pnpm run contracts:check` stays green.
- Never edit files dirty in the shared worktree: `.gitignore`, `context/CURRENT_TASK.md`,
  `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`,
  `deploy/k8s/base/reports/clamav.yaml`. Never edit `context/`, `AGENTS.md`, `CLAUDE.md`.
- Focused tests only (`--runTestsByPath ... --runInBand` or `node --test <file>`). If pnpm
  version-mismatches, use `npx pnpm@9.12.3 ...`.
- Commits: `type(scope): lowercase subject`. Pre-commit runs eslint `--max-warnings=0` + prettier.

### Guardrail citations (workload inventory rows touched)

Per `docs/web-simplification/guardrails/workload-inventory.md` standing rule. Every change in
this plan is **additive** to a running workload; nothing is gated, shrunk, or removed, so no
"breaks if absent" condition is triggered — cited so each task states which pod its diff rides:

- Row 2 `api-gateway-core` (every browser/mobile REST call): T2 (config key + `/me`), T4 (new
  media route), T5 (aggregate strict-parse — rollout coupling).
- Row 4 `alerts-service` (alerts everywhere, notification fan-out): T5 owner facet, T6 write-path
  finding.
- Row 12 `analytics-service` (KPIs): T5 `totalVisitors` verification (documented, no change).
- Row 13 `lpr-service` (plate features): T3 scope fix is mobile-experience-side; T4 owner
  metadata command.
- Row 21 `mobile-experience-service` (mobile reads, push, inbox): T3, T5, and the F9 decision.

`notification-delivery-matrix.md`: push provider is safe-default no-send (`MOBILE_PUSH_ENABLED`
→ `no-send`); T7/F9 must not change that. `external-client-contract-map.md`: no task here
touches a registered-external-client surface (T4 reads the lpr read model; the vendor
`lpr_recognitions_ingest` contract is untouched).

---

## T1 — F3: port the LPR all-sites camera-scope fix (ready, low)

**Problem.** `GET /api/mobile/v1/plates` unfiltered returns empty at all-sites scope: LPR rows
are keyed by the source `cameraId` while the access scope carries the registry id. Without the
registry round-trip, the owner query filters on registry ids only and matches nothing.

**Fix (verified in both trees).** In this branch, `services/mobile-experience/src/mobile-experience.service.ts:432-435`:

```ts
async lprVisits(request: MobileLprListRequest) {
  this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
  const scope = await this.resolveCameraScope(request, 'analytics.lnpr.read');   // ← line 434
  return this.lprVisitsForCameraIds(request, scope.cameraIds);
}
```

`resolveCameraScope` (`:1085-1131`) short-circuits when `requireRows === false` and no filter is
set (`:1095-1108`), returning raw `allowedCameraIds` without the registry alias expansion done at
`:1125-1128`. Eight sibling call sites already pass `true` (`:150,246,482,512,544,586,615,808`).

**Steps.**

1. Change line 434 to `this.resolveCameraScope(request, 'analytics.lnpr.read', true)` and add the
   4-line comment from the brainstorm tree (`worktrees/mobile-brainstorm-v1/.../mobile-experience.service.ts:319-322`):
   requireRows because rows are keyed by source cameraId while scope carries registry id; same
   cameras, both identities — not a wider scope; matches lprVisit/lprVisitHistory.
2. Port ONE spec test from the brainstorm working tree
   (`mobile-experience.service.spec.ts:1067-1110` there): `'resolves registry camera aliases for
an unfiltered plates list'`. Insert it in this branch's
   `services/mobile-experience/src/mobile-experience.service.spec.ts` immediately before
   `it('projects detail correlations as opaque refs...')` at `:1237`. Port by hand — the branches
   diverged at `9cc566ca`; do not `git apply`.
3. **Do NOT port** these parts of the brainstorm diff:
   - `apps/mobile/App.tsx` (frozen shell per MOBILE-001; out of track scope).
   - The spec test `'marks the alert aggregate unavailable instead of claiming zero...'`
     (brainstorm spec `:908-914`). It asserts `completeness === 'unavailable'` while the service
     in BOTH trees still emits `'complete'` (`emptyAlertsList`, here `:1205`) — it is red by
     design; the brainstorm "KNOWN LIE" comment explains why it cannot land alone (widening the
     literal is a contract change bundled into T5).
   - Optional: if you port the KNOWN LIE comment onto `emptyAlertsList` (here `:1205`), correct
     its line refs to this repo: completeness literal is `libs/contracts/src/mobile-v1.ts:181`
     (not `:144`), gateway strict parse is `mobile-experience.client.ts:343` (not `:306`).

**Verify.**

```
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/mobile-experience.service.spec.ts --runInBand
```

**Commit.** `fix(mobile-experience): resolve registry camera aliases for the unfiltered plates list`

**Rollback.** Revert the single commit; the change is one argument + one test.

---

## T2 — F1 (label part): deliver TENANT_DISCOVERY_CONFIG_JSON to api-gateway-core and return the label from /me (ready, medium)

**Problem.** Discovery returns tenant slugs because the label map never reaches the gateway pod.
The consumer already exists: `services/api-gateway/src/api/mobile/mobile-auth.service.ts:424-456`
(`configuredTenantLabels()` parses `TENANT_DISCOVERY_CONFIG_JSON`; `discoveryCandidates()` at
`:408-422` falls back to the realm slug when the map is empty). The key is rendered ONLY into
web-config (`deploy/k8s/base/platform-core/web/configmap.yaml:35`, then
`runtime-bundle.yaml:1999` / `runtime-bundle-cost-cell.yaml:2045`); it is absent from
`deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml`. Fixing mobile-experience-config
(the spec's wording) would achieve nothing for discovery — do not do that.

**Steps.**

1. Chart: add to `deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml` (near the other
   mobile keys, `:100-112`):
   `TENANT_DISCOVERY_CONFIG_JSON: <tenant-discovery-config-json>`
   The placeholder→helm mapping already exists (`tools/deploy/render-helm-runtime-bundle.mjs:94`
   maps it to the `veyviz-hub.tenantDiscoveryConfigJson` include), so no renderer change is needed.
2. Regenerate BOTH bundles (the parity gate is enforced):
   ```
   npx pnpm@9.12.3 run deploy:helm:render:default
   npx pnpm@9.12.3 run deploy:helm:render:cost-cell
   node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce
   ```
   Do NOT touch the dirty `veyviz-product-premium-shared-cost.yaml` values file.
3. If `tools/deploy/helm-runtime-chart.test.mjs` or `validate-helm-runtime-chart.mjs` asserts an
   exact api-gateway-core-config key set, extend the expectation (mirror how web-config's key is
   asserted at `helm-runtime-chart.test.mjs:1836`); optionally add validation that the gateway
   copy of the JSON parses, mirroring `validate-helm-runtime-chart.mjs:567-580`.
4. `/me` label (source, additive): extract the private `configuredTenantLabels()` body from
   `mobile-auth.service.ts:424-456` into a new small helper
   `services/api-gateway/src/api/mobile/tenant-labels.ts` (pure function of `process.env`);
   have `MobileAuthService` delegate to it. In
   `services/api-gateway/src/api/mobile/mobile-read.service.ts:27-29`, wrap the RPC result:
   `const me = await this.experience.me(...); return { ...me, tenantDisplayName: label ?? undefined }`.
   The `/me` payload is composed by mobile-experience (`mobile-experience.service.ts:86-99`) and
   is not schema-validated on the gateway or app side against a strict shape — an optional field
   is additive-safe. Add one case to the existing gateway specs
   (`mobile-read.controller.spec.ts` or a new `tenant-labels.spec.ts`).

**Verify.**

```
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/mobile/mobile-auth.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/mobile/mobile-read.controller.spec.ts --runInBand
node --test tools/deploy/helm-runtime-chart.test.mjs
npx pnpm@9.12.3 run deploy:config:test
```

**Commit.** `feat(api-gateway): deliver tenant display labels to mobile discovery and /me`
(chart + regen in the same commit so the parity gate never sees a half-state).

**Rollback.** Revert the commit and re-run the two render scripts; parity returns byte-identical.

**Explicitly out of this task:** `role`/`siteCount` on the discovery payload — see T8. Do not
bundle it. `POST /api/mobile/v1/auth/config` is UNAUTHENTICATED
(`mobile-auth.controller.ts:90-99`, availability guard only).

---

## T3 — F4: LNPR snapshot media route with the 403/404 truth split (ready, medium)

**Correction to the spec:** mobile-experience is a TCP-only RPC service with no HTTP surface.
Mobile media routes live in api-gateway (`services/api-gateway/src/api/mobile/mobile-media.controller.ts:28-108`)
backed by `MediaService` (`services/api-gateway/src/api/media/media.service.ts`), which already
owns the truth-split predicates from `3571297f`: `isStorageReadDenied` → 503
(`:391-396,417-426`), `isStorageObjectAbsent` → 404 (`:397-399,428-434`), plus tenant-prefix and
camera-scope enforcement in `streamResolvedMedia` (`:331-377`).

**Data reality (read from source):** an LPR visit stores `snapshotUrl` (vendor-supplied
`publicUrl`/`url`, `lpr-recognition-materializer.service.ts:47,137-138,343-348`), `snapshotId`,
and `alertId` (`:89-93`). Alert-owned snapshots already flow through the alert preview route
(`lpr-read.service.ts:743-764` emits `alertRef`/`evidenceRef`-backed media). The missing route is
for visits whose only evidence is a raw stored object URL.

**Steps.**

1. Owner command (lpr-service): add `lpr.visit_session.media_metadata` handler in the lpr domain
   controller (beside the existing visit-session read commands). Payload mirrors
   `mediaMetadataSchema` (`libs/contracts/src/api-gateway-commands.ts:185-188`):
   `{ tenantId, id, kind?: 'entry'|'exit', allowedCameraIds, internalToken }`. Resolution: load
   the visit by `tenantId`+`id`; take `entrySnapshot`/`exitSnapshot` `imageUrl` (or top-level
   `snapshotUrl`); if it parses as `gs://<bucket>/<objectKey>` return
   `{ tenantId, cameraId, bucket, objectKey, contentType: 'image/jpeg' }`; anything else (https
   vendor URL, absent, alert-owned only) → RpcException 404 `media not found`. Never return a raw
   URL to the client path.
2. Contracts: add the command under a new `lpr` group in `API_GATEWAY_INTERNAL_COMMANDS`
   (`libs/contracts/src/api-gateway-commands.ts:436-461` pattern), reuse `mediaMetadataSchema`
   in the payload map (`:637` pattern), then regenerate:
   ```
   npx pnpm@9.12.3 run contracts:catalog
   npx pnpm@9.12.3 run contracts:check
   ```
3. Gateway: add an lpr TCP client to `MediaService` following the alerts/recordings constructor
   pattern (`media.service.ts:56-83`) with `hostEnvKeys: ['LPR_SERVICE_HOST','LPR_HOST']`
   (mirror `services/api-gateway/src/api/lpr/lpr-authority-routing.service.ts:61`). New method
   `streamLprVisitSnapshot({visitId, kind, tenantId, user, sourceIp})` cloning `streamAlertMedia`
   (`:146-183`) with permission `analytics.lnpr.read` and fallback filename
   `${visitId}-${kind}-snapshot.jpg`. New route in `MobileMediaController`:
   `GET api/mobile/v1/plates/:visitId/snapshot/:kind(entry|exit)` (or `?kind=` query, default
   `entry`), `@RequirePermission('analytics.lnpr.read')`, `Cache-Control: no-store`.
4. Projection: in `services/mobile-experience/src/projection.ts` `projectLprSnapshot`
   (`:336-...`), additively emit the proxy path (e.g. `snapshotPath:
'/api/mobile/v1/plates/<id>/snapshot/entry'`) when the raw row carries a stored object URL,
   mirroring how `projectAlert` emits `snapshotUrl` at `:137-139`. Optional field only.
5. IAM/bucket verification (static, read-only — carry the alert-stills lesson): confirm the
   gateway can read whichever bucket real snapshot objects live in.
   `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json:16-33` grants
   `api-gateway-core` `objectViewer` on `veyviz-product-alerts` and `objectAdmin` on
   `veyviz-product-recordings` — those two are covered; any OTHER bucket in a stored
   `gs://` URL would 503 in production exactly like the alert stills did. **Record in the PR:**
   the production shape of `snapshotUrl` is unverified from source; before this rides a train,
   someone with live access must read one real kgf-studio visit row and confirm the bucket.
   Do NOT change the tfvars in this task.

**Verify.**

```
npx pnpm@9.12.3 run contracts:check
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/media/media.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/lpr test -- --runTestsByPath src/domains/lpr-read.service.spec.ts --runInBand   (plus the new owner spec file)
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/projection.spec.ts --runInBand   (if present; else the service spec)
```

**Commit.** `feat(lpr): serve visit snapshot media through the gateway with the 403/404 truth split`

**Rollback.** Revert the commit; regenerate the catalog (`contracts:catalog`) so the command
disappears cleanly. The route is additive — nothing consumes it until the app ships.

---

## T4 — F5 phase 1: byType facet + previous-window aggregate (ready, high)

**Verified consumers and coupling before any edit:**

- Owner: `alerts.stats` handler `services/alerts/src/app.service.ts:1295-1499`. Facets today:
  total, byFloor, byCategory, byFloorCategory, byZoneCategory, byStatus, bySeverity — **no
  byType**; `category` defaults to `'operational'` (`:1395`) and is coarser than `type`.
- mobile-experience parses the owner response through `ownerAlertAggregateResponseSchema`
  (`services/mobile-experience/src/contracts.ts:276-289`, `.passthrough()`) — owner-side field
  additions are safe toward mobile-experience.
- Gateway strict-parses the mobile aggregate: `MobileV1AlertAggregateSchema`
  (`libs/contracts/src/mobile-v1.ts:160-183`, `.strict()`) at
  `services/api-gateway/src/api/mobile/mobile-experience.client.ts:343`
  (endpoint `GET alerts/aggregate`, `mobile-read.controller.ts:388`). **Rollout coupling: if
  mobile-experience emits new aggregate fields before the gateway image rolls, that endpoint
  500s. libs/contracts + api-gateway + mobile-experience must ride ONE train.** The installed
  APK is safe (TS types only, no runtime zod).
- The two other `alerts.stats` consumers do NOT validate: gateway web path
  `services/api-gateway/src/api/alerts/alerts.service.ts:206-218` (pass-through) and gateway
  analytics merge `services/api-gateway/src/api/analytics/analytics.service.ts:441-455`
  (`mergeInfrastructureAlerts`, loose). Owner additions are safe for both.

**Step 0 — byCategory vs byType (30 min, before writing code).** Read the mobile-v2 design
source (`worktrees/mobile-brainstorm-v1/docs/design/mobile-v2/`, the alerts screen +
`HELD-SERVER-WORK.md` F5 row) and answer: are the drawn chips per alert **type** (typeKey, e.g.
`intrusion`) or per **category** (coarse, default `operational`)? If byCategory already satisfies
the design, drop the facet half of this task and note it — the previous-window half stands alone.

**Steps (if byType is needed).**

1. Owner: add a `byType` facet to the `$facet` at `app.service.ts:1378-1445`
   (`$group: { _id: { type: { $ifNull: ['$type', 'unknown'] } }, count: { $sum: 1 } }`, sorted
   `count: -1`) and map it into the return at `:1461-1498` as `byType: [{ type, count }]`.
2. mobile-experience: extend `ownerAlertAggregateResponseSchema` (contracts.ts:276-289) with
   optional `byType`; map it in `projectAlertAggregate` (`mobile-experience.service.ts:1229`).
3. Previous window (lazy path — NO new command, NO owner change): in `alertsForCameraIds`
   (`mobile-experience.service.ts:219-241`), after projecting the aggregate, issue a second
   `OWNER_COMMANDS.alertStats` send with
   `{ from: aggregate.from - (aggregate.to - aggregate.from), to: aggregate.from }` and the same
   filters; attach `previousWindow: { from, to, total }` to the aggregate. Wrap in try/catch —
   on failure omit the field (additive-optional means absent is legal). Sequential is deliberate:
   the owner defaults `from` to ITS start-of-today (`app.service.ts:1309-1315`), so the previous
   window must derive from the returned `from`/`to`, not a locally recomputed midnight.
4. Contract: extend `MobileV1AlertAggregateSchema` (mobile-v1.ts:160-183) with optional
   `byType: z.array(z.object({ type: z.string().min(1).max(160), count: z.number().int().nonnegative() }).strict()).optional()`
   and `previousWindow: z.object({ from: ..., to: ..., total: ... }).strict().optional()`.
   Optional fields keep `.strict()` additive-legal. Do NOT widen `completeness` here unless you
   also take the full change set the T1 KNOWN LIE comment describes.
5. Gateway: no code change needed (`alertAggregate` re-parses through the widened schema), but
   add one client-spec case driving an aggregate WITH the new fields through the real schema.
6. `emptyAlertsList` (`mobile-experience.service.ts:1205`) needs no change (fields optional).

**totalVisitors verification (answered — record, do not "fix" tonight).** The mobile overview
flows mobile-experience `analytics` (`mobile-experience.service.ts:858-895`, reads
`totalVisitors` at `:891`) → `analytics.kpis` (`analytics-core.controller.ts:23` →
`analytics/analytics.service.ts:332`) → `getKpis`
(`services/analytics/src/services/analytics-queries.service.ts:222-242`), whose `baseFilter` is
`{tenantId, agentId?, cameraFilter}` with **no `ts` clause** — `totalVisitors` is a lifetime sum,
not windowed, regardless of the requested window. Changing `getKpis` semantics affects the web
KPIs too (same handler), so the fix is a separate decision — write this finding into the PR body
and the track doc, nothing else.

**totalVisitors — re-verified against source 2026-07-30, unchanged and NOT fixed here.**
`analytics-queries.service.ts` `getKpis(tenantId, agentId?, allowedCameraIds?)` takes no window
argument at all, and its `baseFilter` is `{ tenantId, agentId?, cameraFilter }` with no `ts`
clause on either the `is_mall_entry` aggregate or its all-footfall fallback. **`totalVisitors` is
a lifetime sum and ignores the requested window entirely.** The mobile overview therefore labels
a lifetime number with a period label, which is a wrong number rather than a missing one. The
same handler feeds the web KPIs, so windowing it is a product decision with a blast radius beyond
mobile — held, not fixed.

**Placement deviation from step 3, deliberate.** The previous-window call sits in
`alertsForCameraIds` as planned but behind a default-off `includePreviousWindow` flag that only
`alerts()` sets. The dashboard also calls `alertsForCameraIds` and discards `meta.aggregate`
entirely (it reads rows only), so an ungated second owner round-trip would be spend for a
comparison nobody reads on the app's hottest screen. Two pre-existing dashboard tests also fail
when the flag defaults on, because the extra call displaces the day-window payload they select.

**Verify.**

```
npx pnpm@9.12.3 --filter @veyviz/alerts test -- --runTestsByPath src/app.service.stats.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/mobile-experience.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/mobile/mobile-experience.client.spec.ts --runInBand
npx pnpm@9.12.3 run contracts:check
```

**Commit.** `feat(alerts): additive byType facet and previous-window aggregate for the mobile alerts overview`

**Rollback.** Revert the commit. All fields are optional; no consumer depends on them until the
app does. Deployment note for the train doc: one-train coupling as above.

---

## T5 — F2+F6 replacement: wire-capture before any code (NOT ready — needs live access/credentials)

**Why the specced items are dropped.** Both are already implemented here:

- F2: `projectAlert.occurredAt` uses `timestampField` (`projection.ts:131`; accepts
  string/Date/epoch, `:261-274`). The spec's "projection.ts:257 stringField" resolves in this
  repo to `projectLprTimelineEntry:302` — the LPR visitor-log timeline, not alert cards. Also
  `ownerAlertRowSchema.occurredAt` accepts `string|number|Date` (`contracts.ts:406`), and Nest
  TCP JSON-serializes Dates to ISO strings on the wire, so the spec's Date-object theory cannot
  produce "Time unknown". The telemetry half is likewise unfounded (the only dropped timestamp
  in operational-telemetry is heartbeat `updatedAt`, not alert occurrence).
- F6: `projectedAlertSchema` has optional `floorName`/`zoneName` (`contracts.ts:435,437`),
  `projectAlert` reads them (`projection.ts:127-130`), `p0Location` emits them
  (`mobile-experience.service.ts:1837`, used at `:1879,:1927`), and the owner list returns them
  (`app.service.ts:1103-1105`). Writing the specced code would pass green and change nothing on
  screen.

**What to do instead (one capture serves both).** With operator-entered credentials (never ADB)
on a kgf-studio session, capture ONE real `GET /api/mobile/v1/alerts` response (kgf has real
data; per the standing rule, verify against the wire, not fixtures) and record:

1. Does `occurredAt` arrive on the rows? If yes, "Time unknown" is a client rendering issue
   (mobile-v2 app side, out of this track); if it only vanishes on LPR timeline entries, the fix
   is `stringField`→`timestampField` at `projection.ts:302` — a one-line follow-up.
2. What do `floorName`/`zoneName`/`cameraName` carry — names or frozen IDs? The 2026-07-25 device
   pass and the Piece A analysis (2026-07-26) already showed IDs frozen at write time by the
   owner fallbacks `app.service.ts:502-520` (`cameraName → dto.cameraId` `:505`,
   `floorName → normalizedFloorId/agentId` `:512-513`, `zoneName → resolvedZoneId` `:520`).
   The likely real fix is owner write-path (stop freezing IDs into name columns so the dormant
   `withAlertCamera` read-repair can fire) **plus a Product Owner decision on already-frozen
   rows** (backfill vs read-time `$ifNull` repair vs accept). Do not write that blind — the wire
   row confirms which columns are actually wrong for current data.

**Verify (after any follow-up fix).** `npx pnpm@9.12.3 --filter @veyviz/alerts test -- --runTestsByPath src/app.service.spec.ts --runInBand` plus the mobile-experience service spec.

**Rollback.** n/a (verification first; any fix commits separately).

---

## T6 — F9: the switches filter, severity does not (ready, medium)

**Product Owner decision (2026-07-30):** _"irrespective of the criticality of the alerts. if a
notification switch is turned on that means all alerts should be notified."_ The preference
switches are the filter. Severity is not.

**Consequence for code.** Remove the critical/high severity gate at
`services/mobile-experience/src/services/mobile-push-delivery.service.ts:61`. Delivery is then
governed by the preference alone: `criticalAlerts` ON ⇒ every alert fact enqueues a push
regardless of its severity. Leave the per-device authorization and revocation checks (`:129-140`)
untouched — those are a security boundary, not a preference.

**Volume consequence, stated not hidden.** Sparemate carried 519 alerts and KGF 14 over the same
observed period. With the gate gone, an owner with the switch on receives a push for every one.
The switch is the mitigation the owner asked for; no additional throttle is introduced here. If
volume proves unacceptable in the pilot, the answer is a per-category switch with a real producer
(below), not a reinstated severity gate.

**Two sub-questions this decision does not settle. Implement the recommended default, record it,
do not block.**

- **`lnprHits` and `systemUpdates` have no producer.** Nothing anywhere turns a plate hit or a
  system event into a push; the sole push producer is fed by alert facts. Consulting these
  switches today would be unreachable code. Recommended default: leave them inert, and record
  that a plate-hit push producer is separate, unplanned work. Do not fabricate a producer here.
- **`backgroundPush` defaults to `false`** (`mobile-preferences.service.ts:149`). Read as a push
  master switch it would silently deliver nothing to every existing user the day push is enabled.
  Recommended default: it means "deliver while the app is backgrounded", which the server cannot
  evaluate at enqueue time, so it stays client-side and delivery does not consult it. Document it;
  do not flip the stored default.

**Files.** `services/mobile-experience/src/services/mobile-push-delivery.service.ts` and its
`.spec.ts` — new assertions: a low-severity alert now enqueues, and a device whose preference is
off still does not.

**Verify.**

```
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/services/mobile-push-delivery.service.spec.ts --runInBand
```

---

## T7 — F1 (decision part): role/siteCount on the discovery payload (ready, medium)

**Product Owner decision (2026-07-30): approved.** Exposing the account's role and site count on
the pre-auth discovery response is accepted.

**What that accepts, recorded so it is a decision and not an accident.**
`POST /api/mobile/v1/auth/config` is pre-auth (`mobile-auth.controller.ts:90-99`; only the
availability guard). Anyone who submits an email address learns that account's role and how many
sites the business has.

**What is still required, because it is load and not disclosure.** Computing `role` needs an IAM
lookup on an unauthenticated, attacker-callable path (inventory row 6, `iam-service`). Ship it
with: the existing per-IP rate-limit bucket on this endpoint left intact and asserted in a test;
a short-TTL cache on the lookup so repeated probes for the same address do not fan out to IAM;
and no new field that is more specific than role + count (no names, no emails, no site labels).

**Files.** `MobileV1TenantDiscoveryResponseSchema` (`libs/contracts/src/mobile-v1.ts:529-544`) is
`.strict()` — add `role` and `siteCount` as **optional** (additive). Update
`mobile-auth.service.spec.ts` with: fields present for a known address, absent rather than
fabricated when IAM cannot answer, and the rate limit still enforced.

**Shipped as `role` only; `siteCount` was dropped and needs a Product Owner decision.**
`role` now comes from the account's realm role mappings in
`keycloak-admin.service.ts` (`discoverTenantsByUserEmail`), and is omitted when the account
holds more than one product role rather than picking one. No owner reachable from this
pre-authenticated path holds a site count: IAM knows Keycloak, not topology, and having the
gateway call topology here would let an unauthenticated caller fan out to a second domain
service. Rather than ship a field the owner can never populate, `siteCount` is out of the
contract. Re-adding it is a decision about that fan-out, not a coding task.

**Verify.**

```
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/mobile/mobile-auth.service.spec.ts --runInBand
npx pnpm@9.12.3 run contracts:check
```

---

## T8 — Deferred items record: F7 / F8 / F10 / F11 / F12 (NOT ready)

- **F8** (every notification carries the same sentence): **Product Owner decision 2026-07-30 —
  leave as is for now.** Recorded, not dropped. The whole vocabulary today is two titles
  (`New security alert` / `Security alert requires review`) and exactly one body,
  `Open the alert to review current authorized details.`, built at
  `services/mobile-experience/src/services/mobile-notification-inbox.service.ts:259-288`; the
  row already carries category, severity, site, floor and zone and they are discarded before the
  text is composed. Note for whoever revisits it: the "current **authorized** details" wording
  reads deliberate — a locked-screen notification carrying no privileged content is a defensible
  privacy stance, so reopening this is a decision about how much detail may appear on a lock
  screen, not a bug fix. This entry exists because F8 previously had no task and no recorded
  deferral in any plan — it had fallen through rather than been decided.
- **F7** (mobile report-request route): **CLOSED 2026-07-30 — Product Owner: reading of reports
  on mobile only, not sending.** Reports stays read-only on the phone permanently. Do not
  re-plan a report-request route; the app copy is already corrected so it promises nothing.
- **F10** (enable push in production values): train-6 + real FCM/APNs/Expo credentials (Track
  E8). Config/deployment, forbidden under NOT_READY. Also: the production values file is dirty in
  this shared worktree and must not be edited.
- **F11** ("Forgot password?"): **CLOSED 2026-07-30 — Product Owner: admin reset of password
  only.** No self-service reset flow is built. The Keycloak theme keeps the link removed and the
  test asserting its absence stands; the app's link stays handler-gated and therefore hidden.
  Operational consequence to document for the new account: an operator who forgets their password
  needs a tenant admin to set a new one, so every tenant needs at least one admin who is not the
  locked-out user.
- **F12** (server-side scope persistence): the spec's Sequencing section lists it
  tonight-eligible; the track scope marks it deferred — **the track scope wins; record the
  disagreement** so plan and spec reconcile. Note for whoever picks it up: mobile preferences
  already persist `selectedSiteId`/`selectedFloorId` server-side
  (`mobile-preferences.service.ts:16-17`), so F12 may be partially or wholly done — verify
  against the app's scope model first.

No code, no tests; this section exists so the deferrals are recorded in-plan rather than lost.
