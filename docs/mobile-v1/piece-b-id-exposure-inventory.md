# Piece B — identifier exposure inventory

Read-only survey of `apps/mobile-next` and the code that feeds it. No source was
changed. Everything below is cited `file:line` against the worktree at
`worktrees/closure-integration`, branch `codex/mobile-release-closure-integration-v1`.

The rule being tested: **no identifier from site registration may appear in the
interface; the corresponding name must appear instead.** Identifiers still travel
in requests and responses. This document is only about what a human sees.

`apps/mobile` is the frozen legacy shell. It is cited exactly once, where it is
relevant, and labelled.

---

## 0. The finding that reorders everything else

The mobile client is not rendering the wrong field.

Every screen that shows a camera, floor, zone or site already reads the name
field. `apps/mobile-next/app/alert/[alertId].tsx:158-161` renders
`alert.location.cameraName`, `.siteName`, `.floorName`, `.zoneName`. The p0
contract already carries all four. The client is doing what it was told.

The values in those name fields **are identifiers**, and they were frozen as
identifiers at write time inside the owner services, years upstream of the
screen:

```ts
// services/alerts/src/app.service.ts:502-509
const cameraName =
  (dto as Record<string, unknown>)['cameraName']?.toString() ||
  (cameraDoc as any)?.name ||
  dto.cameraId;                       // <- "cam-03" is now the camera's name
const floorName =
  (payload as Record<string, unknown> | undefined)?.['floorName']?.toString() ||
  agentDoc?.name ||
  (cameraDoc as any)?.floorLabel ||
  normalizedFloorId ||                // <- "full-screen-cinemas-ground"
  (cameraDoc as any)?.agentId;
const zoneName = ... || resolvedZoneId;   // services/alerts/src/app.service.ts:515-520
```

It is then re-applied on the read path, so even a document written correctly
before this fallback existed gets an id at read time:

- `services/alerts/src/app.service.ts:1099` — `cameraName: alert.cameraName ?? alert.cameraId` (list)
- `services/alerts/src/app.service.ts:1150` — same expression (detail)

The same pattern exists in a **second owner**, which the earlier reviews did not
record:

- `services/recordings/src/services/recordings.service.ts:90` — `cameraName: normalizeString(dto.camera?.name) ?? dto.camera.id,`
- read back unmodified at `services/recordings/src/services/recordings.service.ts:439`
- the field is optional in `services/recordings/src/models/recording.model.ts:22`

So this is not an alerts bug. It is a write-time convention shared by at least
two owners: _when a name is missing, store the id in the name column._

Consequence for the spec: **there are zero screens that can be fixed by
re-pointing a render at a different field.** Outcome (a) in the brief's
three-way split is empty. That is the single most important result in this
document, and it is the opposite of what the device symptom suggests.

---

## 1. Every place a raw registration identifier reaches a user's eyes

24 sites. Numbered for reference by the spec. Column _Outcome_ uses the brief's
three letters, defined in section 2.

### 1.1 Alerts list

| #   | Site                                                                                                 | What is on screen                                                                                                                                      | Outcome         |
| --- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| 1   | `src/ui/alerts/AlertPresentationPrimitives.tsx:227-228`                                              | Camera name on the row. Renders `alert.location.cameraName`; the value is `cam-03` / `cam-04`.                                                         | b               |
| 2   | `src/ui/alerts/AlertPresentationPrimitives.tsx:206`                                                  | Same value inside the row's `accessibilityLabel` array. Screen readers speak the id.                                                                   | b               |
| 3   | `src/ui/alerts/AlertPresentationPrimitives.tsx:198` via `src/features/alerts/alertPolicy.ts:132-134` | `locationLabel()` joins `siteName / floorName / zoneName`. On device this renders `full-screen-cinemas-ground` and `…-reception`.                      | b               |
| 4   | `app/(tabs)/alerts.tsx:169`                                                                          | Header subtitle: `scope.sites.find(...)?.name ?? 'Selected site'`. Reads the site's own `name` with no id fallback.                                    | clean — see 2.4 |
| 5   | `src/features/alerts/alertFilterReferences.ts:37`                                                    | Floor filter chip: `floorLabels.set(floorId, location?.floorName ?? floorLabels.get(floorId) ?? floorId)`. **The client itself falls back to the id.** | c               |
| 6   | `src/features/alerts/alertFilterReferences.ts:39`                                                    | Zone filter chip, camera-derived: `… ?? zoneLabels.get(zoneId) ?? zoneId`.                                                                             | c               |
| 7   | `src/features/alerts/alertFilterReferences.ts:45`                                                    | Zone filter chip, zone-row-derived: `zoneLabels.set(zoneId, bounded(zone.name) ?? zoneLabels.get(zoneId) ?? zoneId)`.                                  | c               |

Sites 5-7 are the **only** explicit `?? someId` label fallbacks in the entire
`apps/mobile-next` tree (verified in section 1.10). Note the contrast two lines
above them: `alertFilterReferences.ts:31` builds the camera chip as
`location?.cameraName ?? bounded(camera.name) ?? 'Unnamed camera'` — it refuses
to show the id. Floors and zones did not get the same treatment.

The filter sheet chips are wired at `app/(tabs)/alerts.tsx:230-236` (Floor),
`:237-243` (Zone), `:244-251` (Camera).

Alerts list empty/error states (`app/(tabs)/alerts.tsx`) are static copy. No ids.

### 1.2 Alert detail — `app/alert/[alertId].tsx`

| #   | Site   | What is on screen                                                                                                     | Outcome |
| --- | ------ | --------------------------------------------------------------------------------------------------------------------- | ------- |
| 8   | `:125` | Header subtitle `alert.location.cameraName` → `cam-03`.                                                               | b       |
| 9   | `:158` | `<Row label="Camera" value={alert.location.cameraName} />`.                                                           | b       |
| 10  | `:159` | `<Row label="Site" …siteName />`.                                                                                     | b       |
| 11  | `:160` | `<Row label="Floor" …floorName />` → `full-screen-cinemas-ground`.                                                    | b       |
| 12  | `:161` | `<Row label="Zone" …zoneName />` → `…-reception`.                                                                     | b       |
| 13  | `:173` | **Interpolated sentence** on the Live action: `Open Live - {alert.location.cameraName}` renders `Open Live - cam-03`. | b       |
| 14  | `:205` | `{locationLabel(alert)}` as the scope line on the related-item card.                                                  | b       |

This is the densest cluster in the app: seven of the 24 sites, and the only
place an identifier appears inside prose (site 13).

### 1.3 Recordings list — `src/ui/recordings/RecordingsPresentation.tsx`

| #   | Site       | What is on screen                                                                                                      | Outcome |
| --- | ---------- | ---------------------------------------------------------------------------------------------------------------------- | ------- |
| 15  | `:248-250` | Row title `item.location.cameraName`.                                                                                  | b       |
| 16  | `:231`     | `[item.location.floorName, item.location.siteName].join(' / ')` as the subtitle.                                       | b       |
| 17  | `:235`     | **Interpolated** `accessibilityLabel`: `Open ${item.location.cameraName} recording from …`.                            | b       |
| 18  | `:167-171` | Camera filter chips, `label={camera.name}`, sourced at `app/(tabs)/recordings.tsx:141` from `row.location.cameraName`. | b       |

`app/(tabs)/recordings.tsx:99` builds `siteLabel` from `…?.name ?? 'Selected site'`
— no id fallback.

Recordings was reported failing on both tenants on device (access-restricted on
KGF, service-unavailable on Sparemate), so these four sites are currently
unreachable in production. They are still real: the producer defect at
`services/recordings/src/services/recordings.service.ts:90` is identical to
alerts, so they will surface the moment recordings works.

### 1.4 Recording detail — `src/ui/recordings/RecordingDetailPresentation.tsx`

| #   | Site             | What is on screen                                                                      | Outcome |
| --- | ---------------- | -------------------------------------------------------------------------------------- | ------- |
| 19  | `:56`            | Title `detail.location.cameraName`.                                                    | b       |
| 20  | `:34-36` + `:68` | Location join, and `accessibilityLabel={\`Recording location ${location}\`}`.          | b       |
| 21  | `:83`            | `<Info label="Camera" value={detail.location.cameraName} />`.                          | b       |
| 22  | `:102`           | **Interpolated** `accessibilityLabel={\`Open camera ${detail.location.cameraName}\`}`. | b       |

### 1.5 Settings — `app/settings.tsx`

| #   | Site       | What is on screen                                                                                                          | Outcome |
| --- | ---------- | -------------------------------------------------------------------------------------------------------------------------- | ------- |
| 23  | `:107-108` | `<InfoRow icon="badge" label="Workspace" value={session.session.tenantId.trim()} />` — renders `kgf-studio` / `sparemate`. | b       |

This is the **only direct identifier render** in the app: the one place a field
literally named `…Id` is passed to a UI component as a value. The code says so:

```tsx
// app/settings.tsx:104-106
// The session carries no display name or email, so the workspace is the
// only identity we can honestly show
```

That comment is accurate. `libs/mobile-runtime/src/veyvizPorts.ts:35-44`
(`AuthSession`) has `tenantId?` and no display label of any kind. The adjacent
row at `:110-111` uses `selectedSite?.name?.trim()` and is clean.

### 1.6 Tenant picker — `app/tenant.tsx`

| #   | Site  | What is on screen                                                                                                      | Outcome               |
| --- | ----- | ---------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 24  | `:92` | `title={tenant.displayLabel}`. The name channel exists, but the _server_ fills it with the realm id when unconfigured. | b (deployment config) |

The gap is one line in the gateway:

```ts
// services/api-gateway/src/api/mobile/mobile-auth.service.ts:419
displayName: labels.get(realm) ?? realm,
```

`labels` is parsed from `TENANT_DISCOVERY_CONFIG_JSON` at
`mobile-auth.service.ts:423-454`, which expects `{realm, displayName}` entries.
With no entry, the realm id becomes the display label at
`mobile-auth.service.ts:85` (`displayLabel: candidate.displayName`), and the
client dutifully renders it. `libs/contracts/src/mobile-v1.ts:529-546`
(`MobileV1TenantDiscoveryResponseSchema`) already requires `displayLabel`, so
this is **not** a contract gap — it is a deployment-config gap.

Frozen shell, for comparison only: `apps/mobile/src/native/NativeApp.tsx:6117`
does `stringField(row, 'displayLabel', 'displayName', 'name', 'label') || tenantId`
— the same fallback. **The frozen shell does not solve this one.**

### 1.7 Screens with no identifier exposure

Checked and clean. Listing these matters, because it tells the spec where _not_
to spend effort.

- **Live plane.** `src/features/live/livePresentation.ts` groups by
  `identity.zoneId` (`:17-18`) but displays only `location.zoneName` /
  `.floorName` (`:26-28`) and sorts by `location.cameraName` (`:98`).
  `src/ui/live/LiveGridPresentation.tsx:63` shows
  ``{zoneName ? `Zone: ${zoneName}` : 'All cameras'}``; names at `:91`,
  `:106-108`, `:124`. `src/ui/live/LiveFullscreenPresentation.tsx:24,28,42-44,67`
  likewise. `app/(tabs)/live.tsx` uses ids only as coordinator keys (`:52-58`)
  and route params (`:165`, `:172`). Empty and error copy is static.
- **Dashboard.** `src/features/dashboard/dashboardPolicy.ts` and
  `src/ui/dashboard/DashboardPresentation.tsx` are static copy plus `siteLabel`
  and `location.*Name`. (`dashboardTotalLabel` returning `'Not available'` is
  the separate piece-A defect, not an id exposure.)
- **Analytics.** `src/features/analytics/analyticsPolicy.ts:124-126`
  (`displayNamedCameras`) filters to cameras with a non-empty `name`, and
  `app/analytics/index.tsx:339-341` states the consequence to the operator:
  "Camera analytics is available, but these cameras have no display name yet.
  Name them in camera settings to see them here." No id fallback.
- **Camera detail.** `src/features/camera/cameraDetailPolicy.ts:56-69`
  (`cameraSummaryFromOwner`) rejects the whole payload when
  `cameraName === resourceId` or `cameraName === identity.cameraId`. The screen
  fails rather than shows an id.
- **LNPR / plates.** `src/features/lnpr/lnprPolicy.ts:113-118` runs every
  candidate through `safeHumanName(value, resourceId, camera.cameraId)`, and
  `src/ui/lnpr/LnprListExperience.tsx:575` drops any camera whose name equals
  either id.
- **Notifications screen.** `app/notifications.tsx:238-252` renders only
  `title`, `message`, `severity` and `displayTime(occurredAt)`. See 1.8.
- **Site picker.** `app/site.tsx:132` — `title={item.name?.trim() || 'Unnamed site'}`.
- **Evidence viewer.** `app/evidence/[alertId].tsx` interpolates `alert.title` only.
- **Scope provider.** `src/providers/ScopeProvider.tsx` — all error copy static,
  no name-to-id fallback.
- **Camera related items.** `src/features/camera/cameraRelatedItems.ts` — ids are
  route keys only.

Note what 1.7 costs. Analytics, Camera detail and LNPR all comply with the rule
by **hiding the row**. That is BASELINE-001's chosen pattern applied to names,
and it is why "Plates works but shows fewer cameras" is a plausible field
report. The spec should decide whether hiding is still the right answer once
real names exist.

### 1.8 Latent, not currently on screen

Two exposures exist in the producer and the contract but are not rendered by any
current screen. They become live the day a notification is opened or its source
is displayed.

- `services/mobile-experience/src/services/mobile-notification-inbox.service.ts:273`
  — `source: reportDelivery ? 'Reports' : row.cameraId,`. The human-readable
  "source" of every alert notification **is** a raw camera id.
- `services/mobile-experience/src/services/mobile-notification-inbox.service.ts:275-280`
  — `scope: { cameraId, siteId, floorId, zoneId }`, no name fields.

(The path in the original brief, `services/mobile-experience/src/mobile-notification-inbox.service.ts`,
does not exist. The file is under `src/services/`.)

`libs/mobile-runtime/src/veyvizPorts.ts:270-280` confirms the transported shape:
`source: string; scope: { cameraId: string | null; siteId?; floorId?; zoneId? }`.
`apps/mobile-next/app/notifications.tsx` never reads either field, so the defect
is latent in the client and live in the contract.

### 1.9 Deliberately excluded

Route parameters, React `key=` props, cache-scope keys, coordinator target keys
and equality comparisons. These carry ids by design and are not visible. Also
excluded: `plateText`, `alertId`, `recordingId` and other opaque event
references, which are not site-registration identifiers.

### 1.10 How the sweep was bounded

Two catch-all greps over `apps/mobile-next`, so the count above can be trusted
as complete rather than as "what I happened to open":

1. `\?\?\s*\w*(Id|ID)\b|\|\|\s*\w*(Id|ID)\b` — every id-as-fallback expression.
   **3 hits, all in `alertFilterReferences.ts` (37, 39, 45).** Sites 5-7.
2. JSX interpolation of a `…Id`-suffixed field. 23 hits, all React `key=`,
   route params, cache keys or comparisons — **except `app/settings.tsx:108`.**
   Site 23.

Everything else in the table renders a correctly-named field that happens to
hold an identifier. That is why greps alone would have found 4 of 24 sites.

---

## 2. Is the name available? — the three-way split

- **(a) name already in the response, screen renders the wrong field — 0 sites.**
- **(b) response carries only the id, or the name field is populated with an id
  by the producer — 20 sites** (1, 2, 3, 8-24).
- **(c) name exists but is not joined onto this object anywhere — 3 sites**
  (5, 6, 7).
- Clean / unknown — 1 site (4).

### 2.1 Why (a) is empty

`MobileDisplayLocation` in `libs/contracts/src/mobile-v1-p0.ts` already carries
`cameraName` (required) plus optional `siteName`, `floorName`, `zoneName`. The
alerts list item and the recording row both carry it. The client renders all
four. There is no second, better-named field sitting unread. Verified by reading
every render site in section 1.

### 2.2 Sites 1-3, 8-22 — the name channel exists and is poisoned at the source

Three separate mechanisms have to be corrected, in this order:

**(i) The owner writes an id into the name column.**
`services/alerts/src/app.service.ts:502-520` (alerts, at ingest) and
`services/recordings/src/services/recordings.service.ts:90` (recordings, at
write). This is the origin. Data already written carries an id-shaped name.

**(ii) The owner re-applies the fallback on read.**
`services/alerts/src/app.service.ts:1099` and `:1150`. Even repairing (i) leaves
these two lines re-poisoning correct rows.

**(iii) The BFF's repair join cannot fire.**
`services/mobile-experience/src/mobile-experience.service.ts:1246-1269`
(`withAlertCamera`) already does exactly the right thing — it finds the topology
camera and merges names — but every merge uses `??`:

```ts
cameraName: row.cameraName ?? camera.name,   // :1259
siteName:   row.siteName   ?? camera.siteName,
floorName:  row.floorName  ?? camera.floorName,
zoneName:   row.zoneName   ?? camera.zoneName,
```

`??` only fires on `null`/`undefined`. Because the owner **always** supplies a
value (an id), the join never fires. The repair is present, wired, and dead.
This is a two-character-class defect with a whole-screen consequence.

**(iv) The p0 boundary guards the identity but not the name.**
`mobile-experience.service.ts:1707-1718` (`p0Identity`) rejects a payload where
`row.cameraId === row.id`. Directly below it, `:1728-1737` (`p0Location`) checks
only that `cameraName` is non-empty. An id-valued name passes the boundary
unchallenged. The asymmetry is the reason the defect reaches the device at all —
the projection layer already knows how to refuse a malformed identity, it just
was never asked to refuse a malformed name.

Note that `services/mobile-experience/src/projection.ts` is **clean**:
`projectSite` (`:58-65`) and `projectCamera` (`:90`) resolve names with no id
fallback. `projectRecording:156` (`cameraName: row.cameraName`) passes the
owner's value straight through without adding a fallback of its own. The BFF is
faithfully relaying an id it was given.

### 2.3 Sites 23-24 — no name exists to render

- Site 23 (Settings workspace) is a **contract gap**: `AuthSession` at
  `libs/mobile-runtime/src/veyvizPorts.ts:35-44` has no display-label field.
  Nothing on the device knows the tenant's human name. This requires an
  additive field on the session contract and a gateway change to populate it.
  The name is already known to the gateway at discovery time
  (`MobileV1TenantDiscoveryResponseSchema.displayLabel`, `mobile-v1.ts:529-546`)
  but is dropped once the session is created.
- Site 24 (Tenant picker) is a **deployment-config gap**, not a contract gap.
  The contract requires `displayLabel`; `mobile-auth.service.ts:419` fills it
  with the realm id when `TENANT_DISCOVERY_CONFIG_JSON` lacks the tenant. Fixing
  it means configuring the tenants, not changing any schema.

These two sites share a root: the tenant's human name exists in exactly one
place (gateway config), is exposed at exactly one moment (discovery), and is
never carried forward.

### 2.4 Site 4 — clean, with one unknown

`app/(tabs)/alerts.tsx:169` reads the topology site's own `name` and shows
`'Selected site'` when it is empty. It never shows an id. It would still display
an id-shaped string if `services/topology` stored a site whose `name` column
literally contains its own id.

**Unknown.** I did not trace `services/topology`'s site/camera/floor/zone write
paths to determine whether a registration flow can persist `name === id`. If it
can, then _every_ clean screen in section 1.7 — including the entire Live plane
— would leak, because they all trust the name column. To resolve this, read the
camera/site/zone upsert handlers in `services/topology/src/` and the ingest edge
that registers devices, and check whether `name` is ever defaulted from the id.
This is the highest-value remaining unknown in this document.

### 2.5 Sites 5-7 — outcome (c), with a caveat

The floor and zone chips fall back to the id when no fetched row supplied a
name. Two different situations are collapsed into one fallback:

- **Floors (site 5).** The client never fetches floor rows. It derives floor
  labels from the `floorName` on each camera's p0 location
  (`alertFilterReferences.ts:36-37`). A floor whose cameras all lack `floorName`
  has no name available on the device at all — the name may well exist in
  topology, unfetched. That is genuinely outcome (c).
- **Zones (sites 6-7).** The client _does_ fetch zone rows
  (`alertFilterReferences.ts:42-46`) and still falls back to `zoneId` when
  `zone.name` is empty. If topology has no zone name, this is outcome (b) — the
  name does not exist. If topology has one and the fetch is scoped wrong, it is
  (c).

**Unknown:** which of the two it is on the affected tenants. To resolve, inspect
the zone documents for `full-screen-cinemas-ground` and
`sparemate-chalakudy-ground` in the topology database and check whether `name`
is populated. I could not do this from source.

Regardless of the answer, the _client_ correction is the same and is
unambiguous: sites 5-7 should behave like the camera chip four lines above them
(`alertFilterReferences.ts:31`) and show `'Unnamed floor'` / `'Unnamed zone'`
rather than the id. That change is pure client, needs no deployment, and is
provable by unit test.

---

## 3. Contract gaps — mobile DTOs carrying an id with no matching name

| Contract                                   | Location                                                                                                                                             | Ids carried                                                        | Names carried                                                       | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MobileNotification.scope`                 | `libs/mobile-runtime/src/veyvizPorts.ts:275-280`; produced at `services/mobile-experience/src/services/mobile-notification-inbox.service.ts:275-280` | `cameraId`, `siteId`, `floorId`, `zoneId`                          | **none**                                                            | **Gap.** Confirmed as stated in the brief.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MobileNotification.source`                | `veyvizPorts.ts:~272`; produced at `mobile-notification-inbox.service.ts:273`                                                                        | —                                                                  | field is _named_ `source` and is human-facing                       | **Gap.** Populated with `row.cameraId`. Not a missing field; a field defined as human text and filled with an id.                                                                                                                                                                                                                                                                                                                            |
| `MobileAlertNotificationSourceEventSchema` | `libs/contracts/src/mobile-v1.ts:444-448`                                                                                                            | `cameraId` (required), `siteId`, `floorId`, `zoneId`               | **none**                                                            | **Gap, and it is the upstream root.** This is the alerts→mobile-experience notification event. Because it carries no names, `mobile-notification-inbox.service.ts:49-51` has nothing but ids to store, and `:273` has nothing but an id to show. Fixing the notification screen without fixing this schema is impossible. Producer: `services/alerts/src/services/alerts-notification-projection-dispatcher.ts:17` (`alerts.alert.created`). |
| `MobileV1AnalyticsCameraSchema`            | `libs/contracts/src/mobile-v1.ts:110-119`                                                                                                            | `id` (required), `siteId`, `floorId`, `zoneId` (all optional)      | `name` **optional**                                                 | **Partial gap.** The name channel exists but is not required, and there are no site/floor/zone names at all. No current exposure, because `analyticsPolicy.ts:124-126` drops unnamed cameras.                                                                                                                                                                                                                                                |
| `projectLprVisit` output                   | `services/mobile-experience/src/projection.ts:190-230`                                                                                               | `cameraId`, `siteId`, `floorId`, `zoneId`                          | **none**                                                            | **Gap, currently masked.** The LPR visit row carries no names. The client compensates with a client-side join (see 5.3).                                                                                                                                                                                                                                                                                                                     |
| `MobileIdentity`                           | `libs/contracts/src/mobile-v1-p0.ts:26-36`                                                                                                           | `resourceId`, `cameraId`, `siteId`, `floorId`, `zoneId`, `agentId` | — (paired with `MobileDisplayLocation`)                             | **Not a gap.** By design: identity and location are separate objects and travel together.                                                                                                                                                                                                                                                                                                                                                    |
| `AuthSession`                              | `libs/mobile-runtime/src/veyvizPorts.ts:35-44`                                                                                                       | `tenantId`                                                         | **none**                                                            | **Gap.** Cause of site 23.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MobileDisplayLocation`                    | `libs/contracts/src/mobile-v1-p0.ts`                                                                                                                 | —                                                                  | `cameraName` required; `siteName`, `floorName`, `zoneName` optional | **Not a gap** as a schema. The failure is in what producers put in it.                                                                                                                                                                                                                                                                                                                                                                       |

Summary: **five real contract gaps** (`MobileNotification.scope`,
`MobileNotification.source`, `MobileAlertNotificationSourceEventSchema`,
`projectLprVisit`, `AuthSession`), one partial (`MobileV1AnalyticsCameraSchema`).
Every one of them is on a path that does _not_ currently exhibit the device
symptom — the screens that do exhibit it have a perfectly adequate contract.

---

## 4. The `cameraId` naming trap

### 4.1 Still true, and sharper than reported

`cameraId` carries two different values depending on which direction it is
travelling.

**Response side — `cameraId` is the short edge id (`cam-03`), and the name is
correct.** The projection layer says so explicitly:

```ts
// services/mobile-experience/src/projection.ts:86-89
// `cameraId` is an edge-local short identifier. It must never be promoted to
// the canonical camera resource identity expected by Mobile contracts.
cameraId: row.cameraId,
```

and the p0 boundary enforces it:

```ts
// services/mobile-experience/src/mobile-experience.service.ts:1709
if (row.cameraId === row.id) throw invalidP0OwnerContract();
```

and the media path is literally built from it:

```ts
// services/api-gateway/src/api/mobile/mobile-live.service.ts:477
const mediaPath = `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}…`;
```

**A blind whole-word rename would substitute a canonical id into that path and
break every stream.** The prior review's warning is confirmed.

**Filter side — `cameraId` carries the canonical resource id, and the name is
wrong.** The client says so in a comment:

```ts
// apps/mobile-next/src/features/alerts/alertPolicy.ts:42-44
// The current runtime port names this legacy field cameraId. Its value is
// …
cameraId: filters.cameraResourceId,
```

and again:

```ts
/** The current Gateway cameraId filter explicitly accepts the canonical registry identity. */
// apps/mobile-next/src/features/camera/cameraDetailPolicy.ts:145-150
export function exactCanonicalCameraFilter(cameraResourceId: string) { … return { cameraId: canonical } }
```

### 4.2 Counts — non-test files only, mobile plane only

I counted `\bcameraId\b` in non-test sources under `libs/contracts`,
`libs/mobile-runtime`, `apps/mobile-next`, `services/mobile-experience` and
`services/api-gateway/src/api/mobile`. Test files, `apps/mobile` (frozen), and
non-mobile domains are excluded.

**Response side — 59 sites across 15 files:**

| File                                                                         | Sites | Lines                                                                                                                    |
| ---------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------ |
| `services/api-gateway/src/api/mobile/mobile-live.service.ts`                 | 25    | 22, 55, 65, 110, 113, 127, 198, 202, 204, 226, 250, 343, 409, 411, 423, 428, 433, 438, 445, 471, 477, 481, 490, 493, 506 |
| `apps/mobile-next/src/features/lnpr/lnprPolicy.ts`                           | 4     | 115, 116, 120, 121                                                                                                       |
| `libs/mobile-runtime/src/veyvizPorts.ts`                                     | 7     | 174, 186, 361, 650, 654, 679, 1131                                                                                       |
| `services/mobile-experience/src/mobile-experience.service.ts`                | 5     | 1709, 1712, 1813, 1855, 1865                                                                                             |
| `apps/mobile-next/src/features/camera/cameraDetailPolicy.ts`                 | 3     | 24, 63, 73                                                                                                               |
| `services/api-gateway/src/api/mobile/mobile-live.controller.ts`              | 3     | 38, 71, 148                                                                                                              |
| `services/mobile-experience/src/projection.ts`                               | 3     | 89, 122, 155                                                                                                             |
| `libs/contracts/src/mobile-v1-p0.ts`                                         | 2     | 30, 93                                                                                                                   |
| `apps/mobile-next/app/(tabs)/live.tsx`                                       | 1     | 55                                                                                                                       |
| `apps/mobile-next/app/live/[cameraResourceId].tsx`                           | 1     | 66                                                                                                                       |
| `apps/mobile-next/app/(tabs)/dashboard.tsx`                                  | 1     | 42                                                                                                                       |
| `apps/mobile-next/src/features/dashboard/live/dashboardLivePreviewPolicy.ts` | 1     | 18                                                                                                                       |
| `apps/mobile-next/src/ui/lnpr/LnprListExperience.tsx`                        | 1     | 575                                                                                                                      |
| `services/api-gateway/src/api/mobile/mobile-live-preview-ticket.contract.ts` | 1     | 13                                                                                                                       |
| `services/mobile-experience/src/contracts.ts`                                | 1     | 453 (`ownerRecordingRowSchema`)                                                                                          |

**Filter side — 42 sites across 10 files:**

| File                                                            | Sites | Lines                                                                      |
| --------------------------------------------------------------- | ----- | -------------------------------------------------------------------------- |
| `libs/mobile-runtime/src/veyvizPorts.ts`                        | 9     | 151, 159, 240, 352, 640, 716, 759, 1179, 1190                              |
| `libs/contracts/src/mobile-v1.ts`                               | 7     | 12, 34, 47, 48, 50, 51, 232                                                |
| `services/mobile-experience/src/mobile-experience.service.ts`   | 6     | 350, 416, 529, 1041, 1044, 1233                                            |
| `services/mobile-experience/src/contracts.ts`                   | 6     | 49, 325, 357, 396, 429, 477                                                |
| `apps/mobile-next/src/features/camera/cameraDetailPolicy.ts`    | 5     | 145, 149, 155, 162, 169                                                    |
| `services/api-gateway/src/api/mobile/mobile-read.controller.ts` | 3     | 312, 354, 605 (via `MobileV1ListQuerySchema` / `MobileV1LprHistorySchema`) |
| `apps/mobile-next/src/features/alerts/alertPolicy.ts`           | 2     | 11, 44                                                                     |
| `libs/contracts/src/api-gateway-commands.ts`                    | 2     | 303, 316                                                                   |
| `apps/mobile-next/src/features/lnpr/lnprPolicy.ts`              | 1     | 76                                                                         |
| `apps/mobile-next/app/(tabs)/recordings.tsx`                    | 1     | 57                                                                         |

Five of those 42 are transport plumbing rather than semantic uses — the two
`api-gateway-commands.ts` command envelopes and the three
`mobile-read.controller.ts` decorators. Excluding them gives 37 across 8 files,
which is the figure the earlier review reported.

**Where the earlier "~150 response sites / 35-40 filter sites across 14 files"
came from:** the filter figure matches. The response figure does not, and the
gap is explained by scope — a raw `\bcameraId\b` sweep across
`{libs, apps/mobile-next, services/mobile-experience, services/api-gateway}`
returns **800 occurrences across 125 files**, most of them tests, `libs/shared`
domain types, and unrelated gateway domains (device CSR, polygons, forensics,
watchlist, operations-ledger, `rtsp-auth`, media-ingest guards). ~150 is a
plausible count if `services/topology`, `services/signaling`,
`services/live-transcoder` and test files are included. I did not re-count
those, so I do not claim the ~150 figure is wrong — only that it is not the
mobile-plane number.

### 4.3 One clean boundary worth knowing

Inside `services/api-gateway/src/api/mobile/`, `cameraId` appears **only** in
the live files (`mobile-live.service.ts`, `mobile-live.controller.ts`,
`mobile-live-preview-ticket.contract.ts`) and their specs. Verified by
`grep -rln`. The gateway's alerts, recordings and LPR mobile routes never touch
the name — they hand the whole query object to `ZodValidationPipe` at
`mobile-read.controller.ts:312`, `:354`, `:605`.

So the two meanings live in structurally separate places:

- **short edge id** → api-gateway live plane, p0 identity, projection
- **canonical resource id** → `libs/contracts/src/mobile-v1.ts` query schemas,
  `libs/mobile-runtime` filter types, mobile-experience query handling, client
  policy files

They meet in exactly three files: `libs/mobile-runtime/src/veyvizPorts.ts`
(7 response + 9 filter), `services/mobile-experience/src/mobile-experience.service.ts`
(5 response + 6 filter) and `services/mobile-experience/src/contracts.ts`
(1 response at `:453` + 6 filter). Those three files are where a rename is
dangerous. Everywhere else the two sides do not touch.

### 4.4 The migration pattern already shipped on recordings

`libs/contracts/src/mobile-v1.ts:26-52` is the template. It accepts both names,
declares which one is canonical in a comment, and refuses a request where the
two disagree:

```ts
export const MobileV1RecordingQuerySchema = z
  .object({
    …
    cameraResourceId: MobileV1ResourceIdSchema.optional(),
    // Temporary compatibility alias. It is treated as the canonical resource
    // ID and is never combined with a floor, site, or display name.
    cameraId: MobileV1ResourceIdSchema.optional(),
    …
  })
  .strict()
  .refine(…)
  .refine(
    (value) =>
      value.cameraResourceId === undefined ||
      value.cameraId === undefined ||
      value.cameraResourceId === value.cameraId,
    { message: 'cameraId alias must match cameraResourceId', path: ['cameraId'] },
  );
```

Server side honours it in one line:
`services/mobile-experience/src/mobile-experience.service.ts:350` —
`cameraResourceId: request.query.cameraResourceId ?? request.query.cameraId,`.
Client side uses the new name: `app/(tabs)/recordings.tsx:57` still sends
`cameraId`, so the alias has not yet been retired even on the endpoint that
pioneered it.

The pattern's three properties are what make it safe to copy: additive (old
clients keep working), strict (`.strict()` still rejects unknown keys), and
self-policing (the `.refine` makes a half-migrated caller fail loudly rather
than silently pick one). Applying it to `MobileV1ListQuerySchema.cameraId`
(`mobile-v1.ts:12`) and `MobileV1LprHistoryShape.cameraId` (`:232`) would retire
the filter-side misnomer without touching a single response-side site.

---

## 5. Where names come from today

Three different mechanisms are in production simultaneously. Only one works.

### 5.1 Live — read-time join from topology (works)

`services/api-gateway/src/api/mobile/mobile-live.service.ts:85-169`:

```ts
const resourceId = camera.id?.trim();
const cameraId   = camera.cameraId?.trim();
const agentId    = camera.agentId?.trim();
const cameraName = camera.name?.trim();
if (!resourceId || !cameraId || !agentId || !cameraName) return [];   // :113
…
location: {
  cameraName,
  siteName:  camera.siteName?.trim()  || undefined,
  floorName: camera.floorName?.trim() || camera.floorLabel?.trim() || undefined,
  zoneName:  camera.zoneName?.trim()  || camera.zoneLabel?.trim()  || undefined,
},
```

Two properties make this the working path:

1. It reads the name **off the topology camera row at request time**, so it sees
   whatever the registry says today. Rename a camera and Live updates.
2. `:113` **drops the camera entirely** when it has no name. It never
   substitutes an id. That single guard is the whole reason Live shows names on
   the same session where Alerts shows ids.

The cost is stated honestly: an unnamed camera disappears from Live rather than
appearing badly labelled. The product already accepted that trade in
BASELINE-001.

### 5.2 Alerts and Recordings — denormalised name-at-write-time (broken)

The owner copies the name into its own document when the alert or recording is
created, and the copy is permanent. When the copy fails, the id is stored
instead (section 0). Nothing re-reads topology afterwards, so:

- renaming a camera does not fix historical alerts
- a camera named after the alert was raised stays `cam-03` forever
- the read-path fallbacks at `app.service.ts:1099` / `:1150` re-apply the id
  even if the stored value were later corrected

`withAlertCamera` (`mobile-experience.service.ts:1246-1269`) is a read-time join
that would have fixed all three — it is the Live approach applied to alerts —
but it is unreachable for the reason in 2.2(iii).

### 5.3 LNPR — client-side join (works, quietly)

`apps/mobile-next/src/features/lnpr/lnprPolicy.ts:98-133` builds a
`cameraNames` map from the camera list the client already holds, keyed by both
the canonical `resourceId` and the short `cameraId` (`:120-121` — a neat
sidestep of the whole section-4 trap), and `presentLnprVisit` (`:142-143`) looks
the visit's camera up in it. Every candidate passes through `safeHumanName`,
which rejects a value equal to either identifier.

This is the only place in the codebase that solves the naming problem **without**
a backend change. It works because the client already fetches cameras for the
filter chips, so the join is free. The same trick would work for alert rows —
`alertFilterReferences.ts` already fetches exactly the camera list needed.

### 5.4 What this means for the fix

There is a working pattern to copy (5.1: read-time join, drop on missing name),
a broken pattern to retire (5.2: denormalised name-at-write with id fallback),
and a client-side stopgap that is already proven in this repo (5.3) and could
carry Alerts through the gap before any backend rollout.

---

## 6. Recommended sequence

Smallest and safest first. Each item states whether it is provable without a
deployment.

### Tier 1 — pure client, no contract change, no deployment

Provable by unit test and one APK on the Galaxy F22.

| Step | Change                                                                                                                                                                                                                                                  | Sites fixed   | Effect                                                                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1  | `src/features/alerts/alertFilterReferences.ts:37,39,45` — replace `?? floorId` / `?? zoneId` with `'Unnamed floor'` / `'Unnamed zone'`, matching the camera chip at `:31`.                                                                              | 5, 6, 7       | Stops the client volunteering ids. Three lines.                                                                                                                                               |
| 1.2  | Adopt the LNPR client-side join (5.3) for the alerts list and detail: build a camera-name map from the camera list `alertFilterReferences.ts` already fetches, and prefer it over `alert.location.*` when the location value equals a known identifier. | 1, 2, 3, 8-14 | **The device symptom disappears without touching a server.** This is a stopgap, not the fix — it cannot help alerts for cameras outside the fetched page, and it does nothing for Recordings. |
| 1.3  | Add a shared `safeHumanName`-style guard (already written at `lnprPolicy.ts`, and again at `cameraDetailPolicy.ts:56-69`) to the alerts and recordings presentation layers so an id-shaped value degrades to `'Unnamed camera'` rather than rendering.  | 15-22         | Makes the failure honest on screens the join cannot reach.                                                                                                                                    |

Order 1.1 before 1.2. 1.1 is three lines and independently correct; 1.2 depends
on the same file.

Do **not** ship 1.2 without 1.3 — a partial join produces a list where some rows
show names and some show ids, which is worse to read than uniformly-wrong.

### Tier 2 — additive contract fields, backend rollout required

| Step | Change                                                                                                                                                                                                                                                                                                                                                                                                                                       | Gap closed                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 2.1  | Add optional `cameraName`/`siteName`/`floorName`/`zoneName` to `MobileAlertNotificationSourceEventSchema` (`libs/contracts/src/mobile-v1.ts:444-448`) and populate them in `services/alerts/src/services/alerts-notification-projection-dispatcher.ts`.                                                                                                                                                                                      | Notification source and scope (section 1.8). Strictly additive; old events keep parsing.                        |
| 2.2  | Add the same names to `MobileNotification.scope` and change `mobile-notification-inbox.service.ts:273` to `source: cameraName ?? 'Unknown camera'` — never `row.cameraId`.                                                                                                                                                                                                                                                                   | Latent exposure becomes impossible. Depends on 2.1.                                                             |
| 2.3  | Add an optional display label to `AuthSession` (`libs/mobile-runtime/src/veyvizPorts.ts:35-44`), populate it from the discovery label the gateway already computes, and render it at `app/settings.tsx:108` in place of `tenantId`.                                                                                                                                                                                                          | Site 23.                                                                                                        |
| 2.4  | Configure `TENANT_DISCOVERY_CONFIG_JSON` for every customer tenant so `mobile-auth.service.ts:419` never reaches `?? realm`.                                                                                                                                                                                                                                                                                                                 | Site 24. **Deployment config only — no code change.** Cheapest item on this list; do it first within this tier. |
| 2.5  | Add name fields to `projectLprVisit` (`services/mobile-experience/src/projection.ts:190-230`) so the client-side join in 5.3 becomes a fallback rather than the only mechanism.                                                                                                                                                                                                                                                              | LPR contract gap. Low urgency — nothing is broken today.                                                        |
| 2.6  | Apply the recordings both-fields-accepted pattern (4.4) to `MobileV1ListQuerySchema.cameraId` (`mobile-v1.ts:12`) and `MobileV1LprHistoryShape.cameraId` (`:232`), adding `cameraResourceId` as the canonical name with a matching `.refine`. Then migrate the 42 filter-side call sites and finally retire the alias — including `app/(tabs)/recordings.tsx:57`, which still sends the old name on the endpoint that pioneered the pattern. | The naming trap. **Response-side sites are untouched by this and must not be renamed.**                         |

### Tier 3 — owner services must stop writing ids into names

This is where the defect actually lives. Everything above is containment.

| Step | Change                                                                                                                                                                                                              | Risk                                                                                                                                                                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1  | Add the missing guard at the p0 boundary: `p0Location` (`mobile-experience.service.ts:1728-1737`) should reject a payload where `cameraName` equals `row.cameraId` or the resource id, mirroring `p0Identity:1709`. | **Do this first in the tier, but behind a flag or as a logged warning, not a throw.** Today it would reject essentially every alert from both tenants. Its value is as a detector: turn it on in logging mode and it measures the blast radius before anything is changed. |
| 3.2  | Fix the dead join: change `withAlertCamera` (`:1258-1265`) from `??` to a merge that prefers the topology name whenever the owner's value equals an identifier.                                                     | Contained to the BFF. **No owner-service change, no data migration, and it repairs historical alerts** because it joins at read time. This is the single highest-value change in the whole document.                                                                       |
| 3.3  | Remove the read-path fallbacks `services/alerts/src/app.service.ts:1099` and `:1150`.                                                                                                                               | Small. Makes 3.2 unnecessary for new reads and lets `??` work as intended.                                                                                                                                                                                                 |
| 3.4  | Remove the write-time fallbacks: `services/alerts/src/app.service.ts:502-520` and `services/recordings/src/services/recordings.service.ts:90`. Store `undefined` when no name is known.                             | Requires that every consumer tolerate a missing `cameraName`. `MobileDisplayLocation.cameraName` is **required**, so 3.2 must be in place first or the p0 projection will start throwing. Sequence matters here.                                                           |
| 3.5  | Consider adopting the Live model wholesale for alerts and recordings — join names from topology at read time, drop the denormalised copies.                                                                         | Largest change; a design decision, not a defect fix. Out of scope for piece B.                                                                                                                                                                                             |

### 6.1 The two-line summary of the sequence

- **Client-only, no deployment:** steps 1.1-1.3 and 2.4. Together they remove the
  visible symptom on both tenants and cost roughly a day.
- **The real fix:** step 3.2, one operator change in `withAlertCamera`, which
  repairs historical alerts as well as new ones. Steps 3.3 and 3.4 then remove
  the source of the poison, in that order.

---

## 7. Unknowns

Recorded rather than guessed.

1. **Can `services/topology` persist a camera, site, floor or zone whose `name`
   equals its own id?** If yes, every "clean" screen in 1.7 — including the whole
   Live plane — leaks, and the Live guard at `mobile-live.service.ts:113` would
   not catch it because the name is non-empty. To resolve: read the upsert
   handlers in `services/topology/src/` and the device-registration ingest path.
   **This is the most consequential unknown here.**
2. **Do the zone documents for `full-screen-cinemas-ground` and
   `sparemate-chalakudy-ground` have a populated `name`?** Determines whether
   sites 6-7 are outcome (b) or (c) (see 2.5). Needs a database read, not source.
3. **Does the analytics owner ever put an id into
   `MobileV1AnalyticsCameraSchema.name`?** I traced the mobile-experience side
   (`mobile-experience.service.ts:743-812`) but not the analytics service's own
   projection. No current exposure either way, because
   `analyticsPolicy.ts:124-126` drops unnamed cameras — but the answer decides
   whether analytics silently hides real cameras.
4. **Are there id exposures in screens that currently fail on device?**
   Recordings (both tenants), Plates and Notifications were all failing at the
   last device pass. Sections 1.3, 1.4 and 1.8 are read from source, not
   observed. They should be re-verified on a working session.
5. **The ~150 response-side `cameraId` figure from the earlier review.** My
   mobile-plane count is 59 non-test sites (4.2). I did not sweep
   `services/topology`, `services/signaling` or `services/live-transcoder`, which
   would plausibly account for the difference. I do not claim the earlier figure
   is wrong, only that it is measuring a wider surface.

---

## 8. What was checked and found clean

So a later reader does not repeat the work: `app/(tabs)/live.tsx`,
`src/ui/live/LiveGridPresentation.tsx`, `src/ui/live/LiveFullscreenPresentation.tsx`,
`src/features/live/livePresentation.ts`, `src/ui/dashboard/DashboardPresentation.tsx`,
`src/features/dashboard/dashboardPolicy.ts`, `src/providers/ScopeProvider.tsx`,
`app/analytics/index.tsx`, `src/features/analytics/analyticsPolicy.ts`,
`app/notifications.tsx`, `src/features/notifications/notificationPolicy.ts`,
`app/site.tsx`, `app/evidence/[alertId].tsx`,
`src/features/camera/cameraRelatedItems.ts`,
`src/features/camera/cameraDetailPolicy.ts`, `src/features/lnpr/lnprPolicy.ts`,
`src/ui/lnpr/LnprListExperience.tsx`, `services/mobile-experience/src/projection.ts`.

Empty states and error copy across every screen listed above are static strings
and interpolate no identifier.
