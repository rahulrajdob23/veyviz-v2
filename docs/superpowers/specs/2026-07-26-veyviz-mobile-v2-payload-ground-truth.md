# Veyviz Mobile v2 — Payload and Runtime Ground Truth

**Status:** authoritative. Supersedes any conflicting statement in the seven v2 implementation plans.

This document exists because the original plans were written against the runtime's *type signatures*
rather than its *behaviour*, and invented field names in seven places. Four independent reviews found
the same root cause. Every payload assumption below is derived from source in this repository, with
the file and line cited. **When a plan disagrees with this document, this document is right.**

## Authority order

When establishing what a payload contains, trust in this order:

1. **`apps/mobile/src/services/veyvizPorts.contract.test.mjs`** — the repo's own mock server. Proves
   transport shape (`rows` vs bare array, `nextCursor`, pagination) exactly.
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

### Camera — `getLiveGroups`, `getCameras`, `getCameraDetail`

| Value | Real field(s) | Notes |
| --- | --- | --- |
| Identity | `cameraId`, `id` | |
| Resource | **the row's `id`** | v1 passes `resourceId: camera.id` to the playback pool (`NativeApp.tsx:633`). There is no separate `resourceId` field — do **not** fall back to `cameraId`. |
| Agent | `agentId`, `agent` | **Required** to open a WHEP session or an SD preview. A camera without one is not streamable. |
| Health | **`status`, `state` — a STRING** | `NativeApp.tsx:4605` |
| Site / floor / zone | `siteId`, `floorId`, `zoneId` | **Identifiers, not names** |
| Name | **none** | Neither `getLiveGroups` nor `getCameras` returns a name in the repo's fixtures (`veyvizPorts.contract.test.mjs:175-178`, `:187-198`) |

**There is no boolean `online` field.** `veyvizPorts.contract.test.mjs:187-198` returns
`{ id, cameraId, agentId, siteId, status: 'online' }`. v1 normalises at `NativeApp.tsx:4605-4610`:

```ts
const rawStatus = (stringField(camera, 'status', 'state') || 'degraded').toLowerCase();
const online = rawStatus.includes('offline') ? false
  : rawStatus.includes('online') || rawStatus.includes('healthy') || rawStatus.includes('live') ? true
  : null;   // unknown — NOT false
```

Anything unrecognised is **unknown**, never `false`. A camera of unknown state is not a fault.

### Alert — `getAlerts`, `getAlertDetail`

| Value | Real field(s) |
| --- | --- |
| Identity | `id`, `alertId` |
| Title / type | `title`, `name`, `type`, `typeKey` |
| Severity | `severity`, `level` |
| Status | `status`, `state` |
| Occurred | `occurredAt`, `timestamp`, `createdAt` |
| Camera | `cameraId` |
| Location | `cameraName`, `zoneId`, `siteId` |

`typeKey` matters: spec §2.4 states the watchlist key arrives as `alertTypeKey`. Match `category`,
`type` **and** `typeKey`/`alertTypeKey`, or watchlist matches will never be detected and the
Watchlist Activity screen will be permanently empty.

### Recording — `getRecordings`, `getRecordingDetail`

| Value | Real field(s) |
| --- | --- |
| Identity | `id`, `recordingId` |
| Camera | `cameraId`, `cameraName` |
| Started | `startedAt`, `startTime`, `createdAt` |
| Duration | `durationSeconds`, `duration` |
| Availability | `status` |
| Location | `siteId`, `zoneId` |

### LPR visit — `getLnprVisits`, `getLnprVisitDetail`, `searchVehicleHistoryByPlate`

| Value | Real field(s) |
| --- | --- |
| Identity | `id`, `visitId` |
| Plate | `plateText`, `plate`, `licensePlate` |
| First seen | `firstSeenAt`, `entryAt`, `startedAt`, `createdAt` |
| Last seen | `lastSeenAt`, `exitAt`, `endedAt`, `updatedAt` |
| Occurred | `occurredAt`, `firstSeenAt` |
| Disposition | `policyStatus`, `watchlistStatus`, `status`, `decision`, `severity` |
| Direction | `direction` |
| Vehicle | `vehicleLabel`, `vehicleType`, and nested `make`, `model`, `color` |
| Location | `cameraId`, `siteId`, `floorId`, `zoneId` |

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

| Endpoint | Shape | Cap |
| --- | --- | --- |
| `listSites`, `getCameras`, `getLiveGroups` | bare array in `data` | — |
| `getAlerts`, `getRecordings`, `getLnprVisits` | paged rows | **`DEFAULT_PAGE_LIMIT = 50`, applied server-side** |
| `listNotifications` | `{ rows, nextCursor }` in `data`, cursor in `result.meta` | **`boundedInteger(limit, 25, 1, 50)` — defaults to 25** |
| `getAnalytics` | `{ generatedAt, scope, sections: { overview, alerts, cameras, occupancy, lpr } }` | each section has its own `status` |
| `live/preview-tickets` | `{ ticket, expiresInMs }` | |
| `live/sessions` | `{ cameraId, transport, variant, whepEndpoint, streamToken, expiresInSec }` | **no `resourceId` in the payload** |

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

| Plan | Assumed | Actual |
| --- | --- | --- |
| home, live | `readBoolean(camera, 'online')` | `stringField(camera, 'status', 'state')`, normalise |
| live | camera row has `name` | it does not; resolve from `getCameras` map |
| home, alerts, live | rows carry `siteName` / `zoneName` / `cameraName` | they carry `siteId` / `zoneId`; resolve via maps |
| foundation | `createExpoSecureSessionStorage` honours `requireAuthentication` | it discards it |
| insights | `triageLnprHit(session, visit.id, { decision })` called directly | correct id, but the port throws without a durable idempotency key — go through `NativeMobileLnprTriageRuntime.triage` |
| more | `startPlayback(...).data.uri` | returns `{ recordingId, status }`; source arrives via `onSource` |
| more | `NativeRecordingVideoSurface source={{uri}}` | requires full `PrivateRecordingVideoSource` + `onClose` + `onPlaybackError` |
| live | `PreviewFeedStatus` has 3 members | it has 5, starting at `idle` |
| alerts | evidence codes `'forbidden'` / `'expired'` | `MOBILE_*` codes; no 410 |
| alerts | `clipPath` presence signals a clip exists | it is a required string; always truthy |
| foundation | 401 is a permission failure | 401 is an authentication failure |
| all lists | page 1 is the whole set | server caps at 50 (notifications 25) |
| insights | `alertTypeKey` matched by `category`/`type` | must match `typeKey`/`alertTypeKey` too |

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
