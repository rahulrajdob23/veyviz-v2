# Veyviz Mobile v2 — Payload and Runtime Ground Truth

**Status:** authoritative. Supersedes any conflicting statement in the seven v2 implementation plans.

This document exists because the original plans were written against the runtime's _type signatures_
rather than its _behaviour_, and invented field names in seven places. Four independent reviews found
the same root cause. Every payload assumption below is derived from source in this repository, with
the file and line cited. **When a plan disagrees with this document, this document is right.**

## Authority order

When establishing what a payload contains, trust in this order:

0. **`services/mobile-experience/src/contracts.ts` and `projection.ts`** — the code that _builds_ the
   mobile payload. Every list and detail response passes through `projectAlert`, `projectCamera` or
   `projectRecording`, and every schema is `.strict()`, so a field absent from the schema **cannot
   arrive on the device**. This outranks everything below it. An earlier version of this document
   was derived from the mock server instead and was wrong on five load-bearing points.
1. **`apps/mobile/src/services/veyvizPorts.contract.test.mjs`** — the repo's own mock server. Proves
   client transport shape (`rows` vs bare array, `nextCursor`, pagination), **not** field presence.
   Its fixtures are minimal and omit fields the real projection emits.
2. **`apps/mobile/src/native/NativeApp.tsx` readers** — v1 renders this data in production against
   real tenants. Its `stringField(x, 'a', 'b', 'c')` hedges are the accumulated record of which field
   names actually arrive.
3. **`canonicalModels.ts` / `veyvizPorts.ts` types** — these are mostly `CanonicalRecord &
{ id: string }` open records. They tell you almost nothing about which fields are present. **A
   field being absent from the type does not mean it is absent from the payload, and a field being
   present in the type does not mean it arrives.**

Never invent a field name. If you cannot cite one of the three sources above, read the source before
writing the code.

---

## 1. Entity field names

Hedges are ordered by preference, taken from v1's production readers.

### Camera — `getCameras`, `getCameraDetail`

`projectedCameraSchema` (`contracts.ts:296-306`), `.strict()`:

```ts
{ id?, name?, siteId?, floorId?, zoneId?, status: 'online' | 'offline' | 'degraded', updatedAt? }
```

**Cameras do carry a name.** `projectCamera` reads `stringField(row, 'name', 'displayName', 'label')`
(`projection.ts:77`). An earlier version of this document claimed they carry none, which led the Live
plan to discard the name and render "Unnamed camera" on every tile — worse than v1, which shows the
operator's own camera names.

One caveat that matters: the live endpoint defaults the name to the id —
`name: camera.name?.trim() || cameraId` (`mobile-live.service.ts:97`). So **read `name`, but suppress
it when it equals the row's `id` or `cameraId`**, and only then fall back to the `Unnamed camera`
placeholder. Rendering it unchecked would put a raw identifier in a label, which the spec forbids.

**`status` is a three-value enum and is never absent.** `projectCamera` normalises everything
unrecognised to `'degraded'` (`projection.ts:65-74`) — it never emits null. So `degraded` is a
_known_ state meaning the camera is in trouble, not an unknown one. Mapping it to "unknown" inverts
spec §7's rule that missing diagnostics is never rendered as degraded: it renders degraded as missing
diagnostics, and hides a real fault behind a shrug. Model health as
`'online' | 'offline' | 'degraded' | null`, reserving `null` for a genuinely absent field.

`agentId` is **not** in this schema. It comes from the live endpoint
(`/live/cameras`, `mobile-live.service.ts`), which is a different projection — do not expect it on
`getCameras` rows.

### Alert — `getAlerts`, `getAlertDetail`

`projectedAlertSchema` (`contracts.ts:307-323`), `.strict()` — **fifteen fields, and no others can
arrive**:

```ts
{ id?, title?, typeKey?, watchlistPersonName?, severity, status, cameraId?, cameraName?,
  siteId?, floorId?, zoneId?, occurredAt?, acknowledgedAt?,
  hasPreview: boolean, hasClip: boolean }
```

`typeKey` and `watchlistPersonName` were added on 2026-07-27 by commit `a6403641`, planned in
`docs/superpowers/plans/2026-07-27-veyviz-mobile-v2-watchlist-contract.md`. Everything else in this
section predates that change and is unaffected.

Consequences, each of which contradicts an earlier version of this document:

- **`title` arrives ready to display.** The projection collapses type into it (`projection.ts:90`).
- **`typeKey` is the only machine-readable type.** Do not hedge across `category`, `type` or
  `alertTypeKey` — none of those three cross the boundary. Watchlist detection is
  `typeKey === 'watchlist_match'`.
- **There is no `type`, `alertTypeKey`, `category` or `payload`,** and no `similarity`,
  `similarityThreshold` or `watchlistPersonId`. See §6.
- **`hasClip` is the clip signal**, a real boolean. `clipPath` is `''` when there is no clip
  (`mobile-experience.service.ts:212-214`), so it is also usable — but `hasClip` is the intended one.
  An earlier version claimed `clipPath` was always truthy and "proves nothing", and the alerts plan
  cut video playback on that basis. That reasoning was wrong and the scope should be restored.
- **`cameraName` arrives on the alert**, so no lookup is needed for the camera on an alert card.
- `severity` and `status` are required strings; everything else is optional.

### Recording — `getRecordings`, `getRecordingDetail`

| Value        | Real field(s)                         |
| ------------ | ------------------------------------- |
| Identity     | `id`, `recordingId`                   |
| Camera       | `cameraId`, `cameraName`              |
| Started      | `startedAt`, `startTime`, `createdAt` |
| Duration     | `durationSeconds`, `duration`         |
| Availability | `status`                              |
| Location     | `siteId`, `zoneId`                    |

### LPR visit — `getLnprVisits`, `getLnprVisitDetail`, `searchVehicleHistoryByPlate`

| Value       | Real field(s)                                                       |
| ----------- | ------------------------------------------------------------------- |
| Identity    | `id`, `visitId`                                                     |
| Plate       | `plateText`, `plate`, `licensePlate`                                |
| First seen  | `firstSeenAt`, `entryAt`, `startedAt`, `createdAt`                  |
| Last seen   | `lastSeenAt`, `exitAt`, `endedAt`, `updatedAt`                      |
| Occurred    | `occurredAt`, `firstSeenAt`                                         |
| Disposition | `policyStatus`, `watchlistStatus`, `status`, `decision`, `severity` |
| Direction   | `direction`                                                         |
| Vehicle     | `vehicleLabel`, `vehicleType`, and nested `make`, `model`, `color`  |
| Location    | `cameraId`, `siteId`, `floorId`, `zoneId`                           |

**Triage takes the visit id**, despite the port naming its parameter `hitId`. See §4.

### Site — `listSites`

`{ id, name }` — confirmed at `veyvizPorts.contract.test.mjs` (`[{ id: 'site-1', name: 'HQ' }]`).
Sites are the one entity that genuinely carries a human name. Also hedges `status` and
`subtitle`/`description`.

### Zone — `listZones`

`name`/`label`, `floorId`/`floor`/`levelId`, `floorName`/`levelName`/`floorLabel`.

### Access — `me`

```
{ principalType, principalIds: string[], roles: string[], permissions: string[], scopedPermissions: string[] }
```

`permissions` is an array of permission strings — **not** the seven v2 capability names. A mapping
function is required and no plan wrote one.

---

## 2. Human names — the resolution problem

**Cameras, alerts, recordings and visits carry `siteId` / `zoneId` / `floorId`, not site or zone
names.** Cameras carry no name at all.

v1 resolves this with lookup maps built from the list endpoints (`NativeApp.tsx:4157`,
`cameraNameMap`), then falls back through:

```
cameraName || zoneId || siteId || cameraNames.get(cameraId) || cameraId || 'Unknown location'
```

**v2 must not copy that chain.** Its last three fallbacks render raw identifiers as labels, which the
spec forbids twice (§7 "a raw identifier is never rendered as a name", §12 "no technical identifier
is rendered as a normal label").

Required v2 approach:

1. Build `cameraId → name`, `siteId → name`, `zoneId → name` maps from `getCameras`, `listSites`
   and `listZones` once, at the services layer.
2. Resolve names through those maps.
3. When a name cannot be resolved, **omit that level of the location chain**. If nothing resolves,
   omit the location line entirely rather than showing an identifier.
4. Never fall back to an id.

### Location chains versus primary labels

Rule 3 applies to a **location chain**, where dropping a level still leaves something meaningful.
It does **not** work for an entity's **primary label** — omitting the name of a camera tile leaves a
tile with nothing on it, which is worse than an honest placeholder.

So:

- **Location chain** (site · zone): omit any level that cannot be named. Omit the whole line if
  none resolve. **Floor is never resolvable** — there is no `listFloors` port in `VeyvizApiPorts`,
  so `floorId` has no name source and is always omitted.
- **Primary label** (the camera tile's title, a visit's plate, a site card's heading): render a
  plain-language placeholder — `Unnamed camera` — never the identifier, and never blank.

Note the consequence: several unnamed cameras in one zone are distinguishable only by their location
line. That is a real product limitation, not a bug to code around, and it argues for the backend
supplying camera names. Do not invent a disambiguator such as `Unnamed camera 2` — a number the user
cannot map to anything is an identifier by another name.

This is a new foundation requirement. The original plans assumed `cameraName`, `siteName` and
`zoneName` arrived on every row; they do not.

---

## 3. Transport shapes

| Endpoint                                      | Shape                                                                             | Cap                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `listSites`, `getCameras`, `getLiveGroups`    | bare array in `data`                                                              | —                                                       |
| `getAlerts`, `getRecordings`, `getLnprVisits` | paged rows                                                                        | **`DEFAULT_PAGE_LIMIT = 50`, applied server-side**      |
| `listNotifications`                           | `{ rows, nextCursor }` in `data`, cursor in `result.meta`                         | **`boundedInteger(limit, 25, 1, 50)` — defaults to 25** |
| `getAnalytics`                                | `{ generatedAt, scope, sections: { overview, alerts, cameras, occupancy, lpr } }` | each section has its own `status`                       |
| `live/preview-tickets`                        | `{ ticket, expiresInMs }`                                                         |                                                         |
| `live/sessions`                               | `{ cameraId, transport, variant, whepEndpoint, streamToken, expiresInSec }`       | **no `resourceId` in the payload**                      |

Every list is capped. A plan that fetches page 1 and renders it as the complete set violates spec §7.
Pass `truncation: { shown, capped: rows.length >= limit }` into `resolveResourceState`, or paginate.

---

## 4. Runtime behaviour that types do not reveal

These are the defects that a signature check cannot catch. Each was verified in source.

### `createExpoSecureSessionStorage()` silently discards its options

`mobileSessionRuntime.ts:383-390` builds a closure-level options object with
**`requireAuthentication: false`** and uses it for every call. Its methods take no options parameter
(`:437`, `:459`, `:504`). Passing `{ requireAuthentication: true }` has **no effect**.

Consequence: a biometric gate built on this factory does not exist. v2 must supply its own
`expo-secure-store` adapter inside `redesign-v2/auth/` that forwards
`{ requireAuthentication: true }`, and must test the real adapter — a fake that records the third
argument proves nothing.

Also: do not read the protected key inside the launch `Promise.all`. The keystore prompt must follow
the user's unlock gesture, or the app prompts during Splash.

### `triageLnprHit` throws before any network call

`veyvizPorts.ts:734` calls `requireIdempotencyKey(input.idempotencyKey)`, which **throws** for
anything under 16 characters including `undefined` (`:1149-1155`). So never call the port directly.

Use `NativeMobileLnprTriageRuntime.triage(session, visit.id, input)`
(`mobileLnprTriageRuntime.ts:41-61`), which owns durable key generation, replay and de-duplication —
the same pattern the alerts plan uses for acknowledgement.

**Pass the visit id.** The port names its parameter `hitId` only because the route path is
`/lpr/hits/{id}/triage`. The runtime is the intended caller and its contract is a visit id, on four
independent pieces of evidence:

- `mobileLnprTriageRuntime.ts:41-51` declares the parameter `visitId` and normalises it as
  `normalizedVisitId`.
- `:53` uses it as the in-flight de-duplication scope key.
- `:112-117` rejects the receipt unless `result.data.visitId` equals that same argument.
- `veyvizPorts.contract.test.mjs:439` calls `triageLnprHit(session, 'visit-1', …)` and `:337-345`
  returns `{ visitId: 'visit-1' }`. `NativeApp.tsx:2341` passes its route id straight through.

**Do not hunt for a hit id.** No payload in this repository carries one — `CanonicalLprRelationRefs`
is `{ alertRef?, recordingRef?, evidenceRef? }`. A hedge on field names that do not exist resolves to
`null` for every visit, which hides the triage controls from every user and ships the Insights tab
read-only. An earlier revision of this document claimed the opposite; it was wrong, and this
paragraph replaces it.

One thing to verify on device rather than assume: the receipt check at `:112-117`. If the server ever
returns something other than the posted id in `visitId`, every triage reports a failure for a
decision it actually recorded. The idempotency key prevents double-recording, but the message would
be false — escalate rather than work around it, since `src/services/` is out of scope.

### `startPlayback` does not return a URI

`mobileRecordingPlaybackRuntime.ts:32-57` returns `MobileApiResult<{ recordingId, status: 'ready' }>`.
The playable source arrives **out of band** through the constructor's `onSource(source)` callback as a
`PrivateRecordingVideoSource`:

```ts
{ uri, headers: { authorization: 'Bearer …', 'cache-control': 'no-store' },
  contentType: 'progressive', useCaching: false }
```

It is a **remote HTTPS** source, not a local file. `NativeRecordingVideoSurface` requires
`{ source, onClose, onPlaybackError }` — all three. Dropping `headers` produces a 401.

### `useNativeSdPreview` re-runs when `requestTicket` changes identity

`useNativeSdPreview.ts:164` lists `input.requestTicket` in its effect dependencies. Passing an inline
arrow creates a new identity every render: effect reruns → closes the socket → POSTs a new preview
ticket → `setState` → re-render → **infinite loop**. Memoise with `useCallback` keyed on
`camera.cameraId` and `camera.agentId`.

Its status union is **five** members, not three:
`'idle' | 'connecting' | 'live' | 'stale' | 'unavailable'` (`:7`), and it starts at `'idle'` (`:31`).
Any mapping that treats unknown as failure will paint every tile red on first frame.

### `handleNavigationAway()` clears everything

`mobileAlertEvidenceRuntime.ts:184-190` → `clear()` → deletes the **entire** private evidence
directory. Two screens sharing one runtime instance will wipe each other's media. Give each consumer
its own instance, or hoist evidence loading above both.

### Error codes are `MOBILE_*`

There is no `'forbidden'` or `'expired'` code, and no 410 path. The real codes include:

`MOBILE_SESSION_EXPIRED` (401) · `MOBILE_UNAUTHENTICATED` · `MOBILE_UNAUTHORIZED` ·
`MOBILE_PERMISSION_DENIED` (403) · `MOBILE_FORBIDDEN` · `MOBILE_MEDIA_UNAVAILABLE` (404) ·
`MOBILE_UPSTREAM_UNAVAILABLE` · `MOBILE_OPERATION_TIMEOUT` · `MOBILE_OPERATION_CANCELLED` ·
`MOBILE_REQUEST_CANCELLED` · `MOBILE_VALIDATION_FAILED` · `MOBILE_WHEP_UNAVAILABLE` ·
`MOBILE_AUTHORITY_MISMATCH` · `MOBILE_SESSION_CONTEXT_CHANGED`

**401 is not 403.** A 401 means the session expired or was revoked — an authentication event needing
re-auth, not a permission refusal. Rendering "Your account cannot view this" with no retry leaves a
user permanently stranded after an administrator revokes access.

### Only `getAnalytics` accepts an `AbortSignal`

`veyvizPorts.ts:303-308`. Every other port ignores it. A cancellation design built on signals is
decorative for six of seven loaders; use an in-flight generation guard instead.

### `searchVehicleHistoryByPlate` throws over 32 characters

`requirePlateSearch` (`veyvizPorts.ts:1141-1147`). Per-keystroke search will hit this.

---

## 5. Correction table

Every wrong assumption in the seven plans, and the truth.

| Plan               | Assumed                                                          | Actual                                                                                                                |
| ------------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| home, live         | `readBoolean(camera, 'online')`                                  | `stringField(camera, 'status', 'state')`, normalise                                                                   |
| live               | camera row has `name`                                            | it does not; resolve from `getCameras` map                                                                            |
| home, alerts, live | rows carry `siteName` / `zoneName` / `cameraName`                | they carry `siteId` / `zoneId`; resolve via maps                                                                      |
| foundation         | `createExpoSecureSessionStorage` honours `requireAuthentication` | it discards it                                                                                                        |
| insights           | `triageLnprHit(session, visit.id, { decision })` called directly | correct id, but the port throws without a durable idempotency key — go through `NativeMobileLnprTriageRuntime.triage` |
| more               | `startPlayback(...).data.uri`                                    | returns `{ recordingId, status }`; source arrives via `onSource`                                                      |
| more               | `NativeRecordingVideoSurface source={{uri}}`                     | requires full `PrivateRecordingVideoSource` + `onClose` + `onPlaybackError`                                           |
| live               | `PreviewFeedStatus` has 3 members                                | it has 5, starting at `idle`                                                                                          |
| alerts             | evidence codes `'forbidden'` / `'expired'`                       | `MOBILE_*` codes; no 410                                                                                              |
| alerts             | `clipPath` presence signals a clip exists                        | it is a required string; always truthy                                                                                |
| foundation         | 401 is a permission failure                                      | 401 is an authentication failure                                                                                      |
| all lists          | page 1 is the whole set                                          | server caps at 50 (notifications 25)                                                                                  |
| insights           | `alertTypeKey` matched by `category`/`type`                      | must match `typeKey`/`alertTypeKey` too                                                                               |

---

## 6. RESOLVED — Watchlist Activity, and what deliberately does not cross

**This was a blocker. It was resolved on 2026-07-27 by extending the contract.**

The original problem: `projectedAlertSchema` is `.strict()` and emitted thirteen fields, carrying no
`type`, `typeKey`, `alertTypeKey`, `category` or `payload`, because the projection collapses the
alert type into `title` (`projection.ts:90`). Spec §2.4 makes "people watchlist as a match feed" one
of the four core design decisions, and the Insights plan builds a Watchlist Activity screen on
exactly those fields — so that screen would have shipped permanently empty.

Fixing it required a contract change in `services/mobile-experience/`, which every plan declares
off-limits. The product owner authorised the exception on 2026-07-27, after the alternative was
cutting the screen. It landed as commit `a6403641`, planned in
`docs/superpowers/plans/2026-07-27-veyviz-mobile-v2-watchlist-contract.md`.

**What now crosses the boundary:**

| Field                               | Crosses? | Reason                                                                                                                                                            |
| ----------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typeKey`                           | **yes**  | The machine-readable type. Without it no alert can be classified, and it is useful well beyond watchlist. Watchlist detection is `typeKey === 'watchlist_match'`. |
| `watchlistPersonName`               | **yes**  | The screen's whole purpose is telling the owner _who_ was seen.                                                                                                   |
| `watchlistPersonId`                 | **no**   | An internal identifier the UI must never render.                                                                                                                  |
| `similarity`, `similarityThreshold` | **no**   | See below.                                                                                                                                                        |
| Face imagery or embeddings          | **no**   | Never. Spec §2.4 refuses the person registry on exactly these grounds.                                                                                            |

**On the match score.** The original design showed `91% match, needs 80%`. It is deliberately absent,
for three reasons: it is a biometric confidence value attached to a named individual, the most
sensitive data class in this product, and putting it on a phone deserves its own privacy decision
rather than arriving as a side effect; the design review judged it wrong for the audience, since a
non-technical owner should not be reasoning about face-recognition thresholds; and it could not be
confirmed from source that `similarity` is reliably present on the stored alert row.

If the product owner later wants confidence surfaced, the right shape is a coarse band computed
server-side against the person's configured threshold, so the raw biometric number never leaves the
backend. **Do not add the raw score to the mobile payload.**

A named person on a match feed still warrants a privacy sign-off before release, even without a
score. That is tracked in the release-readiness plan, not here.

Do not build a screen that cannot be populated. Until this is decided, the Insights plan's watchlist
tasks are blocked; its analytics and vehicle-activity tasks are unaffected.

---

## 6. Rules for the revision

1. **Cite or read.** Every field access must trace to §1, or to source you have opened.
2. **Fixtures come from the repo.** Build test payloads from
   `veyvizPorts.contract.test.mjs`, not from what the projection expects. A test whose fixture is
   written from the implementation's assumptions cannot detect a wrong assumption.
3. **Test the composed pair at every integration seam.** Where a module wraps a real runtime, at
   least one test must exercise the real module rather than a fake. The biometric defect is the
   archetype: a passing test certifying a security property the product does not have.
4. **Unknown is never zero and never false.** A `status` that does not parse is `null`, and a `null`
   camera state is not an offline camera.
5. **Never render an identifier as a name.** Omit the level instead.
