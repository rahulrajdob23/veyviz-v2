# Track 5 — Type strengthening: services/alerts, services/analytics, services/topology

## Headline

**Zero `: any` annotations exist in production source across all three services.** Every
one of the 737 `\bany\b` grep hits in these paths is either inside a `.spec.ts` file or is
the English word "any" in a comment. Tracks 1–4 and the targeted fix pass already removed
the `any`s. The remaining weak typing was of two other kinds, and both were found and fixed.

## Found / Changed

| Category | Found | Changed | Note |
| --- | --- | --- | --- |
| `: any` in production source | **0** | 0 | none exist |
| `as unknown as` double casts | 14 | 2 | 12 skipped, each justified below |
| Non-null assertions (`x!.y`) | 4 | 4 | all four removed, none replaced by another escape |
| Weak `Record<string, unknown>` output types | 173 sites | 3 types | only our own constructed shapes narrowed |
| `@ts-ignore` / `@ts-expect-error` | **0** | 0 | none exist |
| `: Function` / `: object` / `: {}` params | **0** | 0 | none exist |

Files changed — three, all inside my lease:

- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\topology\src\services\runtime-config-device-identity.source.ts`
- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\analytics\src\services\analytics.service.ts`
- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\alerts\src\notification.service.ts`

`services/topology/src/services/polygons.service.ts` and its spec are also dirty in
`git diff` — **those are not mine.** They were already modified when I started (the tree
was NOT clean at lease start, contrary to the brief). I did not touch them.

## Change 1 — analytics: a discriminated union erased by a cast, silently dropping alert evidence

`analytics.service.ts` had the same four lines twice, in `aiRuleMeasurementProvenance`
(:1349) and `buildAiRuleAlertContext` (:1453):

```ts
const eventRecord = event as unknown as Record<string, unknown>;
this.addFiniteNumber(measurements, 'queueDepth', eventRecord.queueDepth);
this.addFiniteNumber(measurements, 'occupancy', eventRecord.occupancy);
this.addFiniteNumber(measurements, 'subjectCount', eventRecord.subjectCount);
this.addFiniteNumber(measurements, 'dwellSeconds', eventRecord.dwellSeconds);
```

`event` is `Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>` — a four-member
discriminated union where each member declares a different measurement set. The cast to
`Record<string, unknown>` erased the union so all four names would compile. **Consequence:
rename or drop a field in `AiRuleMeasurementEventSchema` (libs/shared) and this code still
compiles, produces an alert with the metric missing, and logs nothing.** That is the exact
defect class this repo keeps shipping — a failure rendered as a successful result.

Replaced with one `private aiRuleMeasurements(event)` helper reading through `event.intent`,
called from both sites. Deduplicates the two copies at the same time.

Safety argument, written into the code comment: `event` is
`AiRuleMeasurementEventSchema.parse(...)` at `:1019` and every member schema is `.strict()`,
so no field outside the declared set can survive to be read. Insertion order preserved
(queueDepth, occupancy, subjectCount, dwellSeconds) because the object is serialized into
the alert payload.

**Mutation-proven.** Renaming the access to `event.queueDepthRenamed` now fails the build:

```
src/services/analytics.service.ts(1497,62): error TS2339: Property 'queueDepthRenamed'
does not exist on type '{ ... intent: "queue_zone"; ... }'.
```

Under the old cast that identical typo compiled clean as `unknown`. Restored → 0 errors.

**Runnable check already exists — no new test written.** `analytics.service.spec.ts` asserts
exact `metrics:` objects for three of the four intents, and they match the new branch logic
one for one: queue_zone `{queueDepth, occupancy, subjectCount}` (:4543), dwell_zone
`{dwellSeconds, subjectCount}` (:4664, no occupancy), restricted_zone
`{occupancy, subjectCount, dwellSeconds}` (:4815). count_zone is exercised at :4702 without a
metrics assertion. Adding a fourth test would duplicate coverage that is already exact.

## Change 2 — topology: four `!` assertions papering over a filter, and an open-record output type

`runtime-config-device-identity.source.ts`, `buildRuntimeConfigDeviceSnapshot`. Two problems:

**(a)** `rows.filter((row) => row.deviceId?.trim() && ...)` guaranteed `deviceId` was a
non-empty string, but the type could not carry that, so the three consumers each wrote
`row.deviceId!.trim()` — re-doing the trim, and asserting the filter held. A fourth `!` sat
at `clean(camera.cameraId)!` behind an identical `filter`-then-assert. Replaced both with
`flatMap` narrowing once, so `deviceId` and `cameraId` are plain `string` from that point.
The four assertions are **gone, not relocated**.

**(b)** `RuntimeConfigDeviceSnapshot`'s three arrays were typed
`Array<Record<string, unknown> & { tenantId: string }>` — an open record for a shape this
same function constructs in full. Every consumer got `unknown` for fields we always write.
Split into named `RuntimeConfigDeviceRecord` / `RuntimeConfigAgentBinding` /
`RuntimeConfigCameraBinding`. **Deliberately NOT narrowed:** the wire envelope
`RuntimeConfigTopologySnapshotEnvelope` in `runtime-config-refresh.types.ts` stays open —
that is a boundary to the runtime-config owner, this is not.

## Change 3 — alerts: two dead `!` assertions

`notification.service.ts:628-629` — `this.mailer!.sendMail({ from: this.emailConfig.from! })`
sits four lines below `if (!this.mailer || !this.emailConfig.from) return;`. The narrowing
already held; the sibling call site at `:901` does the identical guard with no assertions.
Both `!` deleted, `tsc --noEmit` clean. Two-character diff.

## Skipped, with reasons — 12 of 14 double casts

- **`alerts/app.service.ts:793,798` — `doc as unknown as AlertEntity`.** Mongoose hydrated
  document to entity. Narrowing here without validation would be the lie the lease warns
  about, and the alternative (a real validator on a document we just wrote ourselves) buys
  nothing. Left.
- **`alerts/notification.service.ts:191` — `twilio(...) as unknown as Twilio`.** Third-party
  module shape, `require`d dynamically. Not ours to type.
- **`alerts/notification.service.ts:532,647` and `analytics/analytics.service.ts:1046,1282`,
  `analytics-queries.service.ts:2537,2561,2564,2567`** — all **widening** a typed value to
  `Record<string, unknown>` to feed a function that then fully re-validates every field with
  `typeof` guards (`indexCameraRegistryEntry`, the visit-session mapper). Widening then
  validating is the correct pattern, not a weakness. Narrowing these would be the lie.
- **`alerts/health/alerts-health.controller.ts:207` — `as unknown as Parameters<...>[0]`.**
  Carries a five-line comment explaining that the phase-4 health-source guardrail
  (`tools/architecture`) forbids the literal tenant-id fragment in this file, so the key is
  assembled at runtime. Removing the cast means writing the literal and failing a committed
  gate. Correct as written.

## Skipped — `Record<string, unknown>` at 173 sites

Left alone deliberately. Overwhelmingly these are (a) alert `payload` / `body` fields, which
are genuinely open vendor JSON arriving over the wire, and (b) Mongo query builders, which
genuinely are open records. `indexCameraRegistryEntry(cam: Record<string, unknown>)` is the
model case: it takes rows from four different sources and narrows every field internally with
`typeof` checks — unknown-at-boundary plus validation, exactly right. Narrowing any of these
would produce a confident interface over an unvalidated payload.

## Considered and rejected — `noUncheckedIndexedAccess`

`tsconfig.base.json` already sets `strict: true`. The remaining lever is
`noUncheckedIndexedAccess` / `exactOptionalPropertyTypes`, which `strict` does not include.
Adding them per-service is technically inside my paths, but it is a shared root concern, would
produce hundreds of errors across three services, and nobody asked. Flagging it as a decision
for the owner, not doing it unilaterally mid-cleanup.

## Verification

All run after the changes, on the working tree.

| Check | Baseline | Result |
| --- | --- | --- |
| `pnpm --filter @veyviz/alerts test` | 32 / 186 | **32 suites / 186 tests, all pass** |
| `pnpm --filter @veyviz/analytics test` | 22 / 231 | **22 suites / 231 tests, all pass** |
| `pnpm --filter @veyviz/topology test` | 26 / 103 | **26 suites / 117 tests, all pass** |
| `tsc --noEmit` alerts / analytics / topology | — | **0 errors, all three** |
| `eslint --max-warnings=0` on the 3 changed files | — | **clean** |
| `prettier --check` on the 3 changed files | — | **clean** |

**No test count went down.** Topology went *up*, 103 → 117: that is the other agent's
`polygons.service.spec.ts` work already in the tree, not mine. Alerts and analytics match
baseline exactly.
