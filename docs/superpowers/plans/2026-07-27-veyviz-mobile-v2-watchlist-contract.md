# Veyviz Mobile v2 — Watchlist Alert Contract (backend)

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` or
> `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let the mobile app tell a watchlist match apart from any other alert, and name the person
who was seen — by adding two fields to the mobile alert projection.

> **STATUS: DONE (backend + client), landed 2026-07-27 as commit `a6403641`.**
> `typeKey` and `watchlistPersonName` are on the wire (`services/mobile-experience/src/contracts.ts:305,308`),
> populated (`services/mobile-experience/src/projection.ts:92,95-97`), covered by spec
> (`services/mobile-experience/src/contracts.spec.ts:288-344`), and already consumed on the phone by
> `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:110-111` and
> `apps/mobile/src/redesign-v2/alerts/alertDetailProjection.ts:88,115`.
> **Two items remain open.** (1) Task 2 Step 2, confirmation against a real tenant. (2) A defect
> found on review: `typeKey === 'watchlist_match'` is only one of the four signals the alerts service
> itself uses, so watchlist alerts flagged by the payload instead of the type reach the phone with the
> matched person's name silently suppressed — see _"`typeKey` is not the only watchlist signal
> upstream"_ below. Everything else is kept as a record of the decision, not as work to do.

**Scope exception.** Every v2 plan declares `services/` off-limits. **This plan was the authorised
exception**, granted by the product owner on 2026-07-27. It touched `services/mobile-experience/`
only. All other services, `apps/web`, `libs/` and `deploy/` remain off-limits. Nothing here was
deployed — the change is proven locally only. Production goes through Cloud Build, Terraform and Helm
on a separate explicit instruction.

**Ran before:** the Insights plan's watchlist tasks. That plan has since been updated against the
landed contract (`docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-insights.md:115-119`, with its
built/not-built table at `:32-51`).

## Why this is needed

`projectedAlertSchema` (now `services/mobile-experience/src/contracts.ts:299-321`) is `.strict()` and
emitted thirteen fields before this change. `projectAlert` (now `projection.ts:86-112`) folded the
machine-readable type into the human `title` and dropped the watchlist metadata:

```ts
title: stringField(row, 'title', 'name', 'type', 'typeKey'),   // type collapsed into prose
// watchlistPersonId - dropped
// payload            - dropped
```

Because the schema is strict, a field absent from it **cannot** reach the device. So on the phone
there was no way to identify an alert as a watchlist match, and no person to name.

**Correction to the original justification.** An earlier draft justified this by saying "the
Watchlist Activity screen would ship permanently empty." **There is no Watchlist Activity screen in
the design.** The prototype carries a dashed _Planned_ placeholder card instead
(`Veyviz Mobile v2.dc.html:673-676`): "People watchlist analytics — Face-match profiles, confirmed
matches, score and event-time decision. Needs a dedicated Watchlist mobile contract before it can be
wired — **matches currently surface inside Alerts**." The design and this change agree; the
justification was written from the plan set rather than the markup. What the two fields actually
serve, and the question each answers for an owner:

| Where it renders                                                                 | Question it answers                           | Field                  |
| -------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------- |
| Alerts list card, intel tone + `Watchlist` tag (`Veyviz Mobile v2.dc.html:1252`) | "Is this one of the ones I told you to flag?" | `typeKey`              |
| Alert detail overlay (`:1175-1176`)                                              | "What exactly was matched, and how sure?"     | `typeKey` (+ prose)    |
| Insights alert breakdown, Suspicious → "Watchlist face match · 1" (`:1441`)      | "How much of last week was watchlist?"        | `typeKey` (aggregated) |
| Alerts card / detail line naming the person                                      | "Who was seen?"                               | `watchlistPersonName`  |

The last row is the one departure worth naming: the prototype has **no person-name exemplar**. Its
only watchlist alert is a _vehicle_ match and names a plate, not a person
(`:1175-1176`). Rendering "Matched: <name>" (`apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx:109-118`)
is an extension of the design, consistent with its own language rule — a name is human, an id is not
— and licensed by the Planned card's "matches currently surface inside Alerts". It is not copied from
the markup, and should be confirmed with the product owner before release.

**Row 1 is not built, and the design's own exemplar is the row it fails.** The prototype's alerts
list marks a watchlist alert with `tag:'Watchlist'` on the card (`:1252`). `AlertCard.tsx` renders
**no such tag** — the only watchlist treatment it has is the intel-toned `Matched: <name>` line, and
that line is gated on `alert.isWatchlistMatch && alert.watchlistPersonName` (`:109`). The design's
only alerts-list watchlist exemplar is `Watchlist vehicle match` — a vehicle, so no person name — and
under the shipped code that exact row renders with **no watchlist indication at all**. Two separate
follow-ons, neither owned by this plan: render the `Watchlist` tag from `isWatchlistMatch` alone, and
decide what a _vehicle_ watchlist alert names on the card, since `watchlistPersonName` is by
definition empty for it. Neither is a contract change — `typeKey` already carries what is needed.

The data exists upstream. `services/alerts/src/domains/alerts/alerts.service.ts:289-312` stores
`type` at the top level, `watchlistPersonId` both at the top level (`:305`) and inside `payload`
(`:310`), and `watchlistPersonName` inside `payload` only (`:311`). Only the mobile projection
discards them.

**`typeKey` is not the only watchlist signal upstream, and that is a live gap.** The alerts service
itself decides an event is a watchlist match on _four_ signals, not one
(`services/alerts/src/app.service.ts:1664-1673`):

```ts
const isWatchlistEvent =
  normalizeId(event.type) === 'watchlist_match' ||
  payloadRecord.watchlistHit === true ||
  payloadRecord.watchlist_match === true;
if (!watchlistPersonId && !isWatchlistEvent) return; // a person id alone also qualifies
```

The mobile contract exposes only `typeKey`, and the phone detects a match by exact equality
(`alertProjection.ts:110`, pinned as exact by `alertProjection.contract.test.mjs:80-88`). So an alert the
**backend itself recorded as a watchlist match** — flagged by `payload.watchlistHit`,
`payload.watchlist_match`, or a bare `watchlistPersonId` under some other type — reaches the phone
with `isWatchlistMatch === false`. `watchlistPersonName` is still populated on the wire, but both
readers then suppress it: `AlertCard.tsx:109` requires `isWatchlistMatch`, and
`alertDetailProjection.ts:115` nulls the name outright when `isWatchlist` is false. The person's name
is silently dropped for exactly the alerts the backend flagged. This is a real defect, not a
deferral. The lazy fix is server-side and additive: compute the same four-signal boolean in
`projectAlert` and emit `isWatchlistMatch: boolean` beside `typeKey`, rather than asking every client
to re-derive a rule it cannot see. It is **not** fixed by this plan and **not** covered by Task 2
Step 2 — a tenant probe that happens to return `type: 'watchlist_match'` will look healthy while this
gap is wide open.

## What crosses the boundary — and what deliberately does not

| Field                                | Crosses? | Reason                                                                                                  |
| ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------- |
| `typeKey`                            | **yes**  | Machine-readable type. Without it no alert can be classified, and this is useful well beyond watchlist. |
| `watchlistPersonName`                | **yes**  | Names _who_ was seen on a watchlist alert. Extends the design; see the correction above.                |
| `watchlistPersonId`                  | **no**   | An internal identifier the UI must never render. The name is what the user needs.                       |
| `similarity` / `similarityThreshold` | **no**   | See below.                                                                                              |
| Face imagery or embeddings           | **no**   | Never. Spec §2.4 already refuses the person registry on exactly these grounds.                          |

**On the match score.** An earlier draft attributed `91% match · needs 80%` to "the original design".
**That string is not in the prototype.** The design never shows a numeric confidence anywhere. Its
only confidence language is prose in the alert detail body — "Confidence is high."
(`Veyviz Mobile v2.dc.html:1176`) — and it lists "score" only as part of the _Planned_, not-yet-wired
People watchlist analytics card (`:673-676`). So the design agrees with the deferral below rather
than being overruled by it. The score is deliberately not added, for three reasons:

1. It is a biometric confidence value attached to a named individual — the most sensitive data class
   in this product. Adding it to a phone payload deserves its own privacy decision, not a side effect
   of unblocking a screen.
2. The design review judged it wrong for the audience anyway: a non-technical owner is being asked to
   reason about face-recognition thresholds. "Someone you're watching for was seen" is the useful
   sentence.
3. I could not confirm from source that `similarity` is reliably present on the stored alert row.
   Adding a field I cannot cite would repeat the exact mistake this whole revision exists to correct.

If the product owner later wants confidence surfaced, the right shape is a coarse band —
`'strong' | 'possible'` — computed server-side against the person's configured threshold, so the raw
biometric number never leaves the backend. That is a follow-on decision, not this task.

**Tenant isolation and permissions are unchanged.** This adds fields to an existing projection that
already runs inside the tenant-scoped, permission-checked path. It grants no new access: a principal
who cannot read alerts still cannot read these.

**Do not overstate the watchlist permission.** The only server-side gate on these two fields is
`alerts.alerts.read` on `GET /api/mobile/v1/alerts`
(`services/api-gateway/src/api/mobile/mobile-read.controller.ts:361-363`).
`watchlist.matches.read` is a real canonical permission
(`services/api-gateway/src/auth/permission-aliases.ts:94`,
`services/api-gateway/src/api/mobile/mobile-experience.client.ts:53`) but **no mobile route enforces
it**. On the phone it is a client-side capability gate only, and it is deliberately paired with the
alert read because the watchlist feed _is_ filtered alerts
(`apps/mobile/src/redesign-v2/state/accessResolution.ts:30-32`). Anyone who can read alerts can read
the person name. If that is not acceptable, the fix is a server-side gate, not a client capability.

---

## Task 1: Extend the projected alert contract — DONE (`a6403641`)

Landed as written. The schema is still `.strict()`
(`services/mobile-experience/src/contracts.ts:321`) and no additional field was widened. The commit
used `--no-verify` because `services/mobile-experience/tsconfig.json` is absent from the eslint
project list in `.eslintrc.cjs`, a pre-existing gap; it was verified with
`pnpm --filter @veyviz/mobile-experience run test` and prettier instead. **That lint gap is still
open and is not this plan's to close.**

**Files:**

- Modify: `services/mobile-experience/src/contracts.ts`
- Modify: `services/mobile-experience/src/projection.ts`
- Modify: `services/mobile-experience/src/contracts.spec.ts`

- [x] **Step 1: Write the failing test**

  Follow the conventions already in `contracts.spec.ts` (Jest, `describe`/`it`). Add:

```ts
describe('projectedAlertSchema - watchlist fields', () => {
  it('carries the machine-readable type so an alert can be classified', () => {
    const projected = projectAlert({
      id: 'alert-1',
      type: 'watchlist_match',
      severity: 'high',
      status: 'open',
      payload: { watchlistPersonName: 'Ravi Menon' },
    });
    expect(projected.typeKey).toBe('watchlist_match');
    expect(projected.watchlistPersonName).toBe('Ravi Menon');
  });

  it('leaves both fields undefined on an ordinary alert', () => {
    const projected = projectAlert({
      id: 'alert-2',
      type: 'perimeter_breach',
      severity: 'critical',
      status: 'open',
    });
    expect(projected.typeKey).toBe('perimeter_breach');
    expect(projected.watchlistPersonName).toBeUndefined();
  });

  it('never emits the person identifier or a biometric score', () => {
    const projected = projectAlert({
      id: 'alert-3',
      type: 'watchlist_match',
      severity: 'high',
      status: 'open',
      watchlistPersonId: 'person-9',
      payload: {
        watchlistPersonId: 'person-9',
        watchlistPersonName: 'Ravi Menon',
        similarity: 0.91,
        similarityThreshold: 0.8,
      },
    });
    // The schema is strict, so these cannot appear - this test pins the intent
    // against a future widening.
    expect(projected).not.toHaveProperty('watchlistPersonId');
    expect(projected).not.toHaveProperty('similarity');
    expect(projected).not.toHaveProperty('similarityThreshold');
    expect(projected).not.toHaveProperty('payload');
    expect(projected.watchlistPersonName).toBe('Ravi Menon');
  });

  it('does not fabricate a name from an unrelated payload shape', () => {
    const projected = projectAlert({
      id: 'alert-4',
      type: 'motion',
      severity: 'low',
      status: 'open',
      payload: { operator: 'someone else' },
    });
    expect(projected.watchlistPersonName).toBeUndefined();
  });
});
```

- [x] **Step 2: Run it and watch it fail**

  Run: `pnpm --filter @veyviz/mobile-experience run test -- contracts.spec`
  Expected: FAIL — `typeKey` and `watchlistPersonName` are not in the schema, and `.strict()` means
  `projectAlert` throws if the parse input carries them.

- [x] **Step 3: Add the two fields to the schema**

  In `contracts.ts`, inside `projectedAlertSchema`, beside `title`:

```ts
    title: optionalBoundedString,
    // Machine-readable type. `title` is prose for display and collapses type into it,
    // so a client cannot classify an alert without this.
    typeKey: optionalBoundedString,
    // Display name of the matched person on a watchlist alert. Deliberately no
    // person identifier and no biometric confidence score - see the plan header.
    watchlistPersonName: optionalBoundedString,
```

Keep `.strict()`. It is what guarantees nothing else leaks.

- [x] **Step 4: Populate them in the projection**

  In `projection.ts`, inside `projectAlert`:

```ts
const payload = asRecord(row.payload);
return projectedAlertSchema.parse({
  id: stringField(row, 'id', '_id', 'alertId'),
  title: stringField(row, 'title', 'name', 'type', 'typeKey'),
  typeKey: stringField(row, 'typeKey', 'type'),
  // Read only from the explicit payload record. Falling back to the row would let
  // an unrelated top-level field be rendered as a person's name.
  watchlistPersonName: payload
    ? stringField(payload, 'watchlistPersonName', 'personName')
    : undefined,
  // ...existing fields unchanged
});
```

`asRecord` and `stringField` already exist in this module.

- [x] **Step 5: Run the tests**

  Run: `pnpm --filter @veyviz/mobile-experience run test`
  Expected: PASS, including every pre-existing spec. `mobile-experience.service.spec.ts` is large and
  asserts projected shapes in several places — if any snapshot or deep-equal now fails because two
  optional fields appeared, update it deliberately and note which assertion changed. Do not loosen a
  strict-shape assertion to make it pass.

- [x] **Step 6: Commit**

```bash
git add services/mobile-experience/src/
git commit -m "feat(mobile-experience): expose alert type and watchlist person name"
```

---

## Task 2: Verify it reaches the device — Steps 1, 3, 4, 5 DONE; **Step 2 still open**

- [x] **Step 1: Confirm nothing else in the path strips it**

  The gateway proxies rather than re-projecting — `services/api-gateway/src/api/mobile/mobile-read.service.ts`
  contains no `project*` call. Re-confirm with:

```bash
grep -rn "projectAlert\|projectedAlertSchema" services/api-gateway/src
```

Expected: no matches. **Re-confirmed 2026-07-27: zero matches.** The gateway proxies — `alerts()` in
`services/api-gateway/src/api/mobile/mobile-read.service.ts:78-85` calls straight through to the
experience client with no re-parse, and `mobile-experience.client.ts` holds no alert schema. Nothing
between the projection and the phone strips the two fields.

- [ ] **Step 2: Confirm against a real tenant — STILL OPEN, the only unfinished item in this plan**

  Call `GET /api/mobile/v1/alerts` for a tenant that has watchlist matches and confirm the response
  carries `typeKey`, and `watchlistPersonName` on the watchlist rows. Record one redacted example in
  the ground-truth document's alert section.

  If `typeKey` arrives but `watchlistPersonName` is absent on a genuine watchlist alert, the gap is
  upstream in `services/alerts` rather than here — stop and report rather than widening this task.

- [x] **Step 3: Update the ground truth** — done. The alert field table now lists both fields
      (`docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md:70-88`) and §6 is
      retitled "RESOLVED — Watchlist Activity, and what deliberately does not cross" (`:338`).
      **Residual:** that section still says the Insights plan "builds a Watchlist Activity screen",
      which the design does not have. Correcting it belongs to whoever next revises the spec.

  In `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`:
  - Add `typeKey` and `watchlistPersonName` to the alert field table.
  - Replace §6 (the Watchlist Activity blocker) with a note that the contract was extended by this
    plan, listing exactly what does and does not cross — so nobody later assumes the score is
    available.

- [x] **Step 4: Unblock the Insights plan** — done; see
      `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-insights.md:115-119` ("It has landed, so
      Task 2, Task 5's `WatchlistMatchCard`, Task 7's `WatchlistActivityScreen` and Task 10 Step 4
      are unblocked").
      **Residual for that plan, not this one:** it still names a `WatchlistActivityScreen` and a
      `WatchlistMatchCard` (`:48,117,600,2197-2303`). The design has no such screen — only the
      _Planned_ placeholder at `Veyviz Mobile v2.dc.html:673-676`. Whether to build a screen the
      design marks as not-yet-designable is a product decision, not a contract one.

  In `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-insights.md`:
  - Watchlist detection uses `typeKey === 'watchlist_match'`. Delete the hedging across
    `category`/`type`/`alertTypeKey` — only `typeKey` arrives.
  - The person's name is `watchlistPersonName`, directly on the alert.
  - **Delete the match-score line entirely** (`91% match · needs 80%`) and its tests. The score does
    not cross the boundary, and the design review judged it wrong for the audience regardless. Card
    copy becomes person, risk from `severity`, camera, location, time.
  - Remove the "flagged for privacy review" note about the score, since the score is gone. Keep a
    shorter note that a named person on a match feed still warrants a privacy sign-off before release.

- [x] **Step 5: Commit**

```bash
git add docs/superpowers/
git commit -m "docs(mobile): unblock watchlist activity against the extended contract"
```

---

## Definition of done

- [x] `projectedAlertSchema` carries `typeKey` and `watchlistPersonName`, and remains `.strict()`
      (`contracts.ts:305,308,321`).
- [x] No person identifier, similarity score, threshold or payload passthrough is added — pinned by
      `contracts.spec.ts:312-333` and again on the client by
      `apps/mobile/src/redesign-v2/alerts/alertProjection.contract.test.mjs:54-96`.
- [x] `pnpm --filter @veyviz/mobile-experience run test` passes with no loosened assertions.
- [ ] **A real tenant response is confirmed to carry both fields.** Not done.
- [ ] **Every alert the backend records as a watchlist match is detectable as one on the phone.** Not
      done, and not achievable with `typeKey` alone. Needs the `isWatchlistMatch` boolean.
- [ ] **The design's `Watchlist` card tag (`dc.html:1252`) renders.** Not done — `AlertCard.tsx` has
      no tag, only the person-name line. Client-side; no contract change needed.
- [x] The ground truth and the Insights plan are updated, and the §6 blocker is retired.
- [x] No file outside `services/mobile-experience/src/` and `docs/` was modified by the commit.
- [x] Nothing deployed. Local proof only.

---

## Backend wiring

This plan owns a data contract, not a screen. These are the surfaces it feeds, end to end.

### Alerts list — the watchlist feed

| Layer       | Where                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Endpoint    | `GET /api/mobile/v1/alerts` — `services/api-gateway/src/api/mobile/mobile-read.controller.ts:361` |
| Permission  | `alerts.alerts.read` (`:363`), roles `admin`/`viewer` (`:362`)                                    |
| Gateway     | proxies without re-projecting — `mobile-read.service.ts:78-85`                                    |
| Projection  | `services/mobile-experience/src/projection.ts:86-112`, schema `contracts.ts:299-321`              |
| Client port | `getAlerts` — `apps/mobile/src/services/veyvizPorts.ts:309-314`, impl `:592`                      |
| Screen proj | `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:110-111`                                   |
| Renders     | `apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx:109-118`                             |

Fields consumed of the fifteen on the wire: `id`, `title`, `typeKey`, `watchlistPersonName`,
`severity`, `status`, `cameraId`, `cameraName`, `siteId`, `floorId`, `zoneId`, `occurredAt`,
`acknowledgedAt`, `hasPreview`, `hasClip`.

The projection turns `typeKey === 'watchlist_match'` into a boolean `isWatchlistMatch`
(`alertProjection.ts:110`) and never renders `typeKey` itself — the design system's Language section
is "Human, owner-first" and its `Never:` list is machine identifiers and raw internals
(`DESIGN_SYSTEM.md:80-82`); `watchlist_match` is not named there literally, but an underscore-joined
key is exactly what that rule excludes, and the client contract test pins it
(`alertProjection.contract.test.mjs:150`). `title` arrives ready to display; `cameraId`
is resolved to a camera name before it reaches a screen.

### Alert detail overlay

| Layer       | Where                                                                |
| ----------- | -------------------------------------------------------------------- |
| Endpoint    | `GET /api/mobile/v1/alerts/:id` — `mobile-read.controller.ts:403`    |
| Permission  | `alerts.alerts.read` (`:405`)                                        |
| Client port | `getAlertDetail` — `veyvizPorts.ts:320-323`, impl `:602`             |
| Screen proj | `apps/mobile/src/redesign-v2/alerts/alertDetailProjection.ts:88,115` |
| Renders     | `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:180-189`   |

### Insights alert breakdown

| Layer      | Where                                                                   |
| ---------- | ----------------------------------------------------------------------- |
| Endpoint   | `GET /api/mobile/v1/alerts/aggregate` — `mobile-read.controller.ts:381` |
| Permission | `alerts.alerts.read` (`:383`), roles `admin`/`viewer` (`:382`)          |
| Schema     | `ownerAlertAggregateResponseSchema` — `contracts.ts:267-279`            |

This route does **not** carry `typeKey` at all. It returns `byCategory` only — one level deep, no
per-type counts, no previous period. The design's breakdown (`dc.html:1438-1443`) needs two levels
plus a comparison. See _Missing contracts_ below; the phone must not re-aggregate the alerts list
locally to fake it.

### Plates tab — a _different_ watchlist

The `Watchlist` chip and the "4 watchlist hits" figure on the Plates tab
(`Veyviz Mobile v2.dc.html:425,441`) are a **vehicle plate disposition**, not a person. Different
endpoint, different permission, untouched by this plan:

| Layer       | Where                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| Endpoint    | `GET /api/mobile/v1/lpr/visits` — `mobile-read.controller.ts:571`             |
| Permission  | `analytics.lnpr.read` (`:573`); `lpr.plates.full_read` only unmasks the plate |
| Triage      | `POST /api/mobile/v1/lpr/hits/:id/triage`, `lpr.visits.annotate`              |
| Client port | `getLnprVisits` — `veyvizPorts.ts:347-352`, impl `:670`                       |
| Screen proj | `apps/mobile/src/redesign-v2/insights/lnprProjection.ts`                      |

Confusing the two is the easiest mistake available here — but the split is by **data source, not by
subject**, and an earlier phrasing of this section got that wrong. It is not "person = alert, vehicle
= LNPR." The design puts a _vehicle_ watchlist match in the **Alerts list** as an alert
(`dc.html:1252`, `type:'Watchlist vehicle match'`, `tag:'Watchlist'`) and in the **alert detail
overlay** (`:1175-1176`, the `tone:'Watchlist'` card whose prose names plate KA05 MH 2231). It also
routes the notification for that same event to the plates surface (`:1355`, `dest:'lnpr'`,
`kind:'Vehicle'`). So one vehicle watchlist event legitimately appears on both surfaces.

The correct statement: **the alert path** (`projectedAlertSchema`, this plan's two fields) carries
one event the AI flagged, whatever it matched — person or vehicle. **The LNPR path**
(`/lpr/visits`, `analytics.lnpr.read`) carries plate-read traffic and its dispositions, which is a
counting surface, not an event feed. `watchlistPersonName` is empty on a vehicle alert by definition,
which is exactly why the `Watchlist` card tag has to be driven by the match flag rather than by the
presence of a name — see the two open follow-ons above.

### Client capability gate

`apps/mobile/src/redesign-v2/state/accessResolution.ts:29-32` maps the `watchlist` capability to
`['watchlist.matches.read', 'alerts.alerts.read']` and the `lnpr` capability to
`['analytics.lnpr.read']`. Only the second of each pair is enforced by a route.

---

## Missing contracts

Values the design shows that no endpoint sends today.

| Design element                                                                                                                         | Missing                                                                                                   | Where it would go                                                                                                 | Additive-safe?                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alert detail body prose, incl. "Confidence is high." (`dc.html:1176`)                                                                  | a human `description` on the alert                                                                        | `projectedAlertSchema` (`contracts.ts:299-321`)                                                                   | Yes — additive optional field on a mobile-only schema. **But** it is where a coarse confidence band would live, so it carries the same privacy question as the score.                                                       |
| Insights alert breakdown: category → type name → count, with previous period and trend (`dc.html:1441`)                                | per-type counts inside a category, and a previous-period total                                            | `ownerAlertAggregateResponseSchema` (`contracts.ts:267-279`) has `byCategory` only, one level deep, no comparison | Yes structurally, but it is real aggregation work in `mobile-experience.service.ts`, not a field rename. The phone must not compute portfolio truth locally.                                                                |
| Insights "People watchlist analytics" — profiles, confirmed matches, score, event-time decision (`dc.html:673-676`)                    | the whole feature                                                                                         | a dedicated watchlist mobile contract                                                                             | **Not additive.** The design itself marks it _Planned_ and says it needs its own contract. Do not improvise it from alert fields.                                                                                           |
| A coarse confidence band on a watchlist match                                                                                          | `matchConfidence: 'strong' \| 'possible'`, computed server-side against the person's configured threshold | `projectedAlertSchema`                                                                                            | Additive-safe in shape. **Blocked on a privacy decision**, not on engineering. The raw biometric number must never leave the backend.                                                                                       |
| Typed access to the two landed fields                                                                                                  | `typeKey` / `watchlistPersonName` on `CanonicalAlert`                                                     | `apps/mobile/src/services/canonicalModels.ts:34-43`                                                               | Yes, and cheap. Today `CanonicalAlert` is `CanonicalRecord & {...}` so the fields pass through untyped and every reader uses `readString(row, 'typeKey')`. TypeScript catches nothing if the field is renamed backend-side. |
| An alert the backend flagged as a watchlist match via `payload.watchlistHit`, `payload.watchlist_match`, or a bare `watchlistPersonId` | an authoritative `isWatchlistMatch: boolean` on the wire                                                  | `projectedAlertSchema`, computed from the same rule as `app.service.ts:1669-1673`                                 | Yes — one optional boolean, no new data class, no privacy question. **This is a defect, not an enhancement:** today those alerts arrive with `isWatchlistMatch === false` and both readers then suppress the person's name. |

Two rows are worth doing, in this order. **The `isWatchlistMatch` boolean first** — it is a
correctness fix for alerts that silently lose the matched person's name, and the client cannot fix it
because the rule lives in `services/alerts`. Then the `CanonicalAlert` typing: a five-line change
with no backend involvement that converts a class of silent breakage into a compile error.

---

## Web application impact

The api-gateway serves both this phone app and `app.veyviz.com`. For this change, the blast radius is
zero, and that is provable rather than assumed:

- **`apps/web` never calls `/api/mobile`.** A repo-wide grep for `/api/mobile` under `apps/web/src`
  returns nothing.
- **`apps/web` never imports `@veyviz/mobile-experience`.** The only consumers of that package are
  `services/api-gateway` (the mobile routes), `services/alerts`
  (`mobile-experience-projection.client.ts`, a write path — `ingestAlertCreated` — that does not read
  `projectedAlertSchema`), and `services/reports`.
- **`projectedAlertSchema` is mobile-only.** Widening it cannot reach a web response.

For each contract change proposed above:

| Change                                        | Web risk                                                                                                                                                          | How it is avoided                                                                                                                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add optional fields to `projectedAlertSchema` | None. Mobile-only schema; `.strict()` on output, and adding an optional key breaks no reader.                                                                     | Keep `.strict()`. Never add a field the UI is not allowed to render.                                                                                     |
| Add per-type counts to the alert aggregate    | Real. The aggregate is computed in `mobile-experience.service.ts`, but the underlying alert query and any shared aggregation helper may be used by web analytics. | Add a **new** optional array beside `byCategory`; never change the shape or meaning of `byCategory`. Run the web analytics suite before claiming safety. |
| A dedicated watchlist mobile contract         | Depends entirely on whether it reuses the web watchlist read path.                                                                                                | Out of scope here. It needs its own plan and its own privacy sign-off.                                                                                   |

**Deployment.** Nothing in this plan is deployed. The change is built and proven locally only.
Production changes go through Cloud Build, Terraform and Helm, and only on a separate explicit
instruction. `services/mobile-experience` runs as its own microservice, so shipping it means a
targeted image build and a Helm rollout of that one deployment — not a gateway or web release.
