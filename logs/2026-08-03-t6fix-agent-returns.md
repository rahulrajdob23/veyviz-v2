# Track-6 review-findings workflow wf_25cded43-f2e - raw agent returns

Copied out of the workflow journal, which lives under the session directory and does not survive the job being deleted.

## agent afef254f7916de0e1

# FINDING 6 (High) — HOLDS, both halves. Fixed.

Report file: `C:/Users/rahul/.claude/jobs/601c7091/tmp/finding6-mobile-unlock-delay.md`

## Does it hold — evidence read at HEAD before changing anything

**(a) failed READ silently becomes `oneMinute` — holds, in TWO places, not one.**

- `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:97-102` — `.catch(() => undefined)` leaves state at the initial `DEFAULT_UNLOCK_DELAY`, so the chip paints "1 min" as the owner's answer.
- `apps/mobile/src/redesign-v2/RedesignV2App.tsx:699-711` — same swallow, and this is the one that matters: its value is passed as `gracePeriodMs` to `useAuthController` (`:720`), i.e. the delay actually enforced. Owner who chose "Immediately" gets 60 s of open access after a read failure, silently.
- Track 6 rewrote the comment at `SettingsScreen.tsx:91-96` and left both catches. Codex's description is accurate.

**(b) failed WRITE swallowed after the chip moved — holds.** `SettingsScreen.tsx:154-157` moves the chip, then fire-and-forget `setItemAsync(...).catch(() => undefined)`. Store keeps the old value, screen states the new one, owner told nothing, next launch silently reverts.

## What changed

`settingsModel.ts` gained `DEFAULT_UNLOCK_DELAY` (lifted out of `SettingsScreen.tsx:31`, which was duplicated as a bare `'oneMinute'` literal in `RedesignV2App.tsx:711` with comments in both files warning they must not drift), plus `UNREADABLE_UNLOCK_DELAY = 'immediately'` and one shared `readUnlockDelay` / `writeUnlockDelay` pair both screens now call.

The distinction the old code missed: `getItemAsync` **resolves to null** when nothing was ever stored (→ product default, 1 min); it **rejects** when the store cannot answer (→ fail closed to zero grace). Same rule `shouldRequireUnlock` (`auth/biometricState.ts:114-115`) already applies to an unknown background time.

`SettingsScreen.tsx`: an unreadable store now shows a `theme.color.warning` caption under the chips saying the saved choice could not be read and unlock is being required straight away — otherwise the "Immediately" chip claims to be the owner's answer. A failed write puts the chip back to the previous value and raises an `Alert.alert` (the file's existing failure pattern at `:136`); the optimistic move is kept so the tap still feels immediate.

## Mutation proof — each applied alone, then reverted

| Mutation | Result |
| --- | --- |
| `readUnlockDelay` catch returns `{ option: DEFAULT_UNLOCK_DELAY, unreadable: false }` (old behaviour) | FAIL 1/16 — `a store that cannot be read fails closed to no grace at all, and says so` |
| `writeUnlockDelay` catch returns `true` (swallow) | FAIL 1/16 — `a failed write of the unlock delay is reported, never swallowed` |
| `selectUnlockDelay` restored to fire-and-forget `.catch(() => undefined)` | FAIL 1/16 — `the Settings screen puts the chip back when the write did not land` |
| `useStoredUnlockDelay` restored to raw `getItemAsync` + `?? 'oneMinute'` | FAIL 1/16 — `the app applies the same unlock delay the Settings chip shows` |

All restored; full suite green after.

## Checks, verbatim

```
$ cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"
ℹ tests 590
ℹ suites 0
ℹ pass 590
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8044.9797

$ cd apps/mobile && node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
tokens+contrast exit 0

$ node tools/i18n/check-hardcoded-ui-strings.mjs
hardcoded-ui-strings exit=0
$ node tools/i18n/check-arabic-locales.mjs
arabic-locales exit=0

$ npx eslint --max-warnings=0 <four changed files>
ESLint: No issues found
eslint exit=0
```

Baseline 583 → **590** (7 new cases, none deleted). `git diff --stat` on my four files: 204 insertions / 32 deletions — no CRLF inflation.

## Correction to the brief

The brief said new wording "must go through the normal copy path — a hardcoded string fails the committed gate". **That is a web fact, not a mobile one, and I did not act on it.** `tools/i18n/check-hardcoded-ui-strings.mjs:15-18` scans only `apps/web/app/` and `apps/web/components/`; `tools/i18n/check-arabic-locales.mjs:6-8` reads only `apps/web/i18n/messages/*`. `apps/mobile/src/redesign-v2` has no i18n layer at all — every string there is a hardcoded English literal. New copy went into `settingsModel.ts` beside the existing constants (that screen's real copy path) and is asserted by a contract test.

**Owner item, pre-existing and outside this finding:** the mobile app ships English only, so an Arabic-speaking owner reads an English security warning. Repo-wide for mobile, not introduced here.

## Not changed, deliberately

`SettingsScreen.tsx:151` theme write has the same swallowed shape, but the chosen theme applies to the session regardless and the cost of a lost write is opening in the other colour next launch — not a security claim. Codex did not flag it.

## Outside my paths

Nothing. No change needed in `apps/web`, `services/**`, `deploy/**`, `tools/deploy/**`. All writes confined to `apps/mobile/**`.

## agent a9d74c01f4e9c070d

# FINDING 2 (High) — VideoCanvasOverlay zone-save guard race

Report file: `C:/Users/rahul/.claude/jobs/601c7091/tmp/web-zone-guard.md`

## Does it hold? YES.

Evidence read at HEAD:
- `apps/web/components/drawing/VideoCanvasOverlay.tsx:1010` `const [roisLoadFailed, setRoisLoadFailed] = useState(false);`
- `:1018` `const [, setLoadingRois] = useState(false);` — grep confirms the only references anywhere are `setLoadingRois` at `:1857`, `:1869`, `:1910`. The loading value is discarded; nothing can gate on "a read is in flight".
- The load effect at `:1846` does not reset `roisLoadFailed` when it begins, and does not clear `rois` when it begins (only in the no-camera early return). It writes the flag only at `:1868`, `:1890`, `:1905` — all after `await getPolygonsSnapshot(...)`.
- `persistRois:2662` reads the flag and PUTs `/web-api/polygons` with `cameraId: cameraKey`.

So the sequence is real: camera A read ok → flag `false`, `rois = [A's zones]`. Select camera B → effect re-runs, read in flight, flag still `false` and `rois` still A's. A replace in that window writes A's zones (or empty) onto B and the guard says yes.

Codex's "the test is weak" also holds: the old assertion only checked `if (roisLoadFailed) {` appears earlier in file text than `method: 'PUT'` — true with or without the race.

## What I changed

A boolean cannot answer "which camera do the zones on screen belong to". Replaced it with the camera key.

1. NEW `apps/web/lib/zone-save-guard.ts` (21 lines): `ZonesReadForCamera = string | null`, `ZONES_NOT_READ`, `zonesReadFrom(cameraKey, gotZones)`, `canReplaceCameraZones(readForCamera, cameraKey)`. Extracted so the sequence is runnable — `apps/web` cannot render components here (no `next`, no `@testing-library`; jest `testMatch` is `**/*.spec.ts` on `testEnvironment: node`).
2. `VideoCanvasOverlay.tsx`: `roisLoadFailed: boolean` → `roisReadForCamera: ZonesReadForCamera`; re-armed to `ZONES_NOT_READ` **synchronously in the effect body before `const loadRois`**, i.e. before the first `await`, and in the no-camera/rtsp branch; set via `zonesReadFrom(cameraKey, …)` on the offline-snapshot, success and catch paths (same "a stored snapshot counts as read" semantics, now tied to the camera); guard is now `if (!canReplaceCameraZones(roisReadForCamera, cameraKey))`; dead `setLoadingRois` state and its three calls deleted.

Diff: component +21/−12, spec +52/−7, one new 21-line file. No line-ending inflation.

## Test + mutation proof

Two halves in `apps/web/lib/failed-read-is-not-empty.spec.ts`: a new 3-test `describe` driving the real guard functions through the actual sequence (A ok → savable to A; select B, in flight → NOT savable to B; B fails → not savable; B lands → savable; plus A's-zones-to-B and empty-key), and a race-aware structural check that slices the load effect out of the source and asserts the re-arm appears **before the first `await`** in that slice.

Mutation 1 — move the re-arm after `await getPolygonsSnapshot`:
```
FAIL  × the zone editor refuses to save zones it never managed to read (2 ms)
    expect(received).toBeLessThan(expected)
    Expected: < 140
    Received:   191
    > 101 |     expect(loadEffect.indexOf('setRoisReadForCamera(ZONES_NOT_READ);')).toBeLessThan(
Tests: 1 failed, 8 passed, 9 total
```
Mutation 2 — predicate `readForCamera !== ZONES_NOT_READ` instead of `=== cameraKey`:
```
FAIL  × never lets one camera zones be written onto another (50 ms)
    Expected: false
    Received: true
    > 27 |     expect(canReplaceCameraZones(zonesReadFrom('cam-a', true), 'cam-b')).toBe(false);
Tests: 1 failed, 8 passed, 9 total
```
Restored — green:
```
PASS lib/failed-read-is-not-empty.spec.ts (8.446 s)
  zones can only be written back to the camera they were read from
    √ blocks a replace while the newly selected camera is still loading (15 ms)
    √ never lets one camera zones be written onto another (4 ms)
    √ refuses when there is no camera to write to (2 ms)
  a failed read is never rendered as a confident empty result
    √ inventory analytics data separates "could not load" from "none configured" (11 ms)
    √ watchlist keeps a failed recipient lookup from accusing saved recipients (9 ms)
    √ notification routing never invents recipients from the watchlist subscribers (5 ms)
    √ the zone editor refuses to save zones it never managed to read (11 ms)
    √ the operations ledger says so when a section came back empty because it failed (10 ms)
    √ ships both messages in both locales (15 ms)
Test Suites: 1 passed, 1 total
Tests:       9 passed, 9 total
```

## Verbatim checks

```
$ node tools/i18n/check-hardcoded-ui-strings.mjs      -> exit 0 (no output)
$ node tools/i18n/check-arabic-locales.mjs            -> exit 0 (no output)

$ npx prettier --check lib/zone-save-guard.ts lib/failed-read-is-not-empty.spec.ts components/drawing/VideoCanvasOverlay.tsx
Checking formatting...
All matched files use Prettier code style!
exit 0

$ npx pnpm@9.12.3 exec eslint --max-warnings=0 <the three files>
Pages directory cannot be found at . If using a custom path, please configure with the `no-html-link-for-pages` rule in your eslint config file.
exit 0

$ npx tsc --noEmit --noResolve --jsx preserve --target es2020 --moduleResolution node --module esnext <the three files>
exit 2 — 47 errors, ALL artefacts of --noResolve:
  37 x TS2307 "Cannot find module …" / TS1259 (every import)
  10 x missing lib/@types: TS2550 replaceAll (:605, pre-existing), TS2580 process (:1973/:2002/:2070,
       pre-existing), TS2304 __dirname (spec), 5 inside @types/react itself.
Zero errors attributable to the edit.
```
COULD NOT RUN: `pnpm --filter @veyviz/web build|lint|test` (no `next`; `lint` is `next lint`). No full `.tsx` typecheck, no render/browser test.

## What my code needs from the server (topology polygons.service.ts — NOT edited)

My guard treats **HTTP 200 + empty array as a genuine "no zones on this camera"** and permits the replace. Preferred contract, in order:
1. **A read the server could not complete must return non-2xx.** `VideoCanvasOverlay.tsx:1878` already throws on `!response.ok`, which now lands in the catch → `ZONES_NOT_READ` → replace blocked + "zones could not be loaded" toast. Needs zero further web change. Corrupt stored zones must not be silently flattened into a 200 `[]`.
2. If the status must stay 200, add an additive field, e.g. `{ items: [...], completeness: 'unavailable' }` (same vocabulary `mobile-experience` uses). That needs a small extra web change — the response is currently read only as `payload.items ?? payload.data`. Say the word and I will wire it.
A **partial** result is the dangerous middle case: returned as a plain 200 list, the client will PUT the survivors back and the dropped zones are gone permanently.

## Also found in my file, NOT fixed — orchestrator decision

1. **`persistRois` has exactly one caller: `handleClear` (:3087)** — it is the only PUT to `/web-api/polygons` in `apps/web`. There is no "Save zones" button on that path; Save goes through the calibration endpoints. The guard I fixed therefore protects Clear only.
2. **The same defect is live on the calibration lane, which IS the button operators press.** `handleSaveCalibrationDraft:2850` builds the draft from `rois` and whole-replaces the camera's geometry with no read-completeness guard. `rois` has two sources — the polygons read and the calibration read at `:1930` — and the calibration read's `.catch` (`:1965`) does **not** clear `rois`, so a failed calibration read for camera B leaves camera A's zones on screen and Save Draft writes them to B. Correct fix is a second `calibrationReadForCamera` gate (null at effect start, set to `calibrationRegistryId` in `.then` including the legitimate "no calibration exists" branch, left null in `.catch`) applied to save-draft and publish. Not done: distinct finding Codex did not raise, it interacts with `calibrationGeometryActiveRef` and with which read owns `rois`, and I cannot render-test here — a wrong guard would block legitimate calibration saves.
3. **`handleClear` empties the canvas before calling `persistRois`,** so when the guard blocks, the screen shows zero zones for a camera that still has zones. Toast explains it, canvas does not. Fix is to snapshot `rois` and restore on `'blocked'`; left alone because handleClear also clears `currentPoints`/`selectedRoiId` and sets `calibrationDirty`, and a partial restore is its own inconsistency.

## agent aa9bedf68787f2de6

# Track-6 corrections — alerts / analytics / topology lane

Report also written to `C:/Users/rahul/.claude/jobs/601c7091/tmp/alerts-analytics-topology.md`.

Files written: `services/topology/src/services/polygons.service.ts`, `services/topology/src/services/polygons.service.spec.ts` (new), `services/analytics/src/services/analytics.service.ts`, `services/analytics/src/services/analytics-redis-retry.spec.ts`. Nothing in `services/alerts/**` — no finding landed there.

---

## FINDING 3 (High) — topology polygons: corrupt zones read as "no zones"

### Does it hold? YES.

`polygons.service.ts:65-76` at HEAD:

```ts
return Object.values(raw)
  .map((entry) => this.parseRoi(entry))
  .filter((roi): roi is Roi => Boolean(roi));
```

`parseRoi` (`:162-172`) returns `null` both on a JSON parse throw and on a structurally wrong record (`!parsed?.id || !Array.isArray(parsed.points)`), and `.filter` drops them. Traced the whole path: `list()` → `TopologyDomainService.polygonsList` (`domains/topology/topology.service.ts:373-380`, passes the array straight through) → `@MessagePattern({cmd:'polygons.list'})` (`topology.controller.ts:141`) → gateway `api/polygons/polygons.service.ts:46` → gateway `polygons.controller.ts:59` `GET /api/polygons`. Bare array end to end, HTTP 200, no envelope — nowhere for a "partial" flag to live. And the danger is not theoretical: `replace()` (`:78-100`) does `redis.del(key)` **before** writing, so a whole-list PUT built on a silently-shortened read deletes every zone the read failed to report.

### Contract I chose — THE WEB AGENT SHOULD READ THIS

**Refuse the read. Not drop-and-report.**

- `GET /api/polygons?cameraId=X` returns **`200` with `[]`** if and only if the camera genuinely has no stored zones. That answer is now trustworthy and it is safe for the canvas to permit a whole-list PUT on it.
- If any stored field is unparseable or structurally invalid, the read now **fails with HTTP 500** naming the offending field ids: `Stored zones for camera <id> are unreadable (1 of 3: roi-2); refusing to report a partial list`. Verified this survives the hop: `services/topology/src/http-rpc-exception.filter.ts:14-30` serialises `status`/`statusCode`/`message` from the `HttpException` and the gateway re-raises it, so the browser sees 500 + that text.

Why not drop-and-report (`{ rois, unreadable }`): it is a wire-shape change on a bare array consumed by the gateway controller and the web canvas — a cross-boundary contract change landing in the same hour another agent is rewriting the consumer. Refusing the read gets the same guarantee ("caller can always tell corruption from emptiness") with zero shape change; the distinction rides the status code, which every client already handles.

Escape hatch, preserved deliberately and written into the code comment: one corrupt field does not lock the operator out, because recovery does not go through this endpoint — `DELETE /api/polygons?cameraId=X` with no `id` (`remove()` `:126`, gateway schema makes `id` optional) deletes the key outright, and `POST /api/polygons` (`saveOne`) still works.

### What changed

`list()` iterates `Object.entries(raw)`, collects readable ROIs and unreadable field names separately, throws `InternalServerErrorException` naming the fields if any were unreadable. `parseRoi` unchanged. +30/-4.

### Mutation proof

New spec, 4 cases. Deleted the `if (unreadable.length) { throw ... }` block:

```
√ returns an empty list only when the camera really has no stored zones (13 ms)
√ returns every readable zone when nothing is corrupt (2 ms)
× refuses the read when a stored zone is unparseable instead of reporting a shorter list (6 ms)
× refuses the read when a stored zone parses but has lost its points (2 ms)
Tests: 2 failed, 2 passed, 4 total
```

Restored:

```
√ returns an empty list only when the camera really has no stored zones (13 ms)
√ returns every readable zone when nothing is corrupt (4 ms)
√ refuses the read when a stored zone is unparseable instead of reporting a shorter list (31 ms)
√ refuses the read when a stored zone parses but has lost its points (1 ms)
Tests: 4 passed, 4 total
```

Exactly the two corruption cases fail on revert; the emptiness cases stay green — which is the point, emptiness must not become an error.

---

## FINDING 9 (Medium) — analytics Redis retry has no shutdown guard

### Does it hold? YES.

`analytics.service.ts:474-478` schedules `setTimeout(() => void this.onModuleInit(), 10_000)`. `onModuleDestroy` (`:482-489`) clears that timer — but the race is one step past the timer: once it has **fired** it nulls `redisRetryTimer` and enters `onModuleInit`, which then sits on `await this.redis.connect()`. A shutdown during that await clears nothing (handle already null), runs the final `flush()` and `quit()`, and then `connect()` resolves and the continuation sets `running = true`, starts three `consumeStream` loops and both `setInterval`s — after teardown, never cleared again. The track-6 comment claiming re-entry "cannot double-start them" is about double-start; it does not cover post-teardown start.

### What changed

`private destroyed = false`, set at the top of `onModuleDestroy`; early return at the top of `onModuleInit`; a second check immediately after `await connect()` that disconnects and returns; and a check before scheduling a retry in the `catch`. +18/-0.

### Mutation proof

Removed the post-`connect()` guard:

```
√ retries a boot connection that failed instead of going permanently deaf (18 ms)
√ does not schedule a retry once connected (7 ms)
× does not restart consumers when a retry connects after shutdown (15 ms)
  ● expect(received).toBe(expected) // Object.is equality
    Expected: false
    Received: true
    > 128 |     expect((service as any).running).toBe(false);
Tests: 1 failed, 2 passed, 3 total
```

Restored:

```
√ retries a boot connection that failed instead of going permanently deaf (27 ms)
√ does not schedule a retry once connected (12 ms)
√ does not restart consumers when a retry connects after shutdown (7 ms)
Tests: 3 passed, 3 total
```

---

## Verbatim check output

`npx pnpm@9.12.3 --filter @veyviz/topology test`
```
Test Suites: 26 passed, 26 total
Tests:       103 passed, 103 total
Snapshots:   0 total
Time:        66.834 s
```
(baseline 25/99 → 26/103; +1 suite, +4 tests, all new)

`npx pnpm@9.12.3 --filter @veyviz/analytics test`
```
A worker process has failed to exit gracefully and has been force exited. ...
Test Suites: 22 passed, 22 total
Tests:       231 passed, 231 total
Snapshots:   0 total
Time:        67.626 s
```
(baseline 22/230 → 22/231)

`npx pnpm@9.12.3 --filter @veyviz/alerts test`
```
A worker process has failed to exit gracefully and has been force exited. ...
Test Suites: 32 passed, 32 total
Tests:       186 passed, 186 total
Snapshots:   0 total
Time:        145.25 s
```
(baseline 32/186, unchanged — nothing touched in alerts)

`cd services/analytics && npx tsc --noEmit -p tsconfig.json`
```
TypeScript: No errors found
```

`npx pnpm@9.12.3 --filter @veyviz/topology build` → `nest build`, exit 0.

`npx eslint --max-warnings=0` on all four touched files:
```
ESLint: No issues found
```

`npx prettier --write` on all four → `All files formatted correctly`. `git diff --stat` for my paths: analytics.service.ts +18, analytics-redis-retry.spec.ts +37, polygons.service.ts +30/-4, plus new polygons.service.spec.ts. No line-ending inflation.

**On the "worker process has failed to exit gracefully" warning: it is not mine.** It appears in the `@veyviz/alerts` run, which I never touched; it appears in the analytics full run with my service fix and the **original** unmodified spec (230 tests); and it does not appear running `analytics-redis-retry.spec.ts` alone with `--detectOpenHandles` (no handles reported). One HEAD control run was quiet — intermittent host noise, not a regression.

---

## Outside my paths — still needs doing

1. **`apps/web` polygon canvas (the web agent).** Contract is now: `200 + []` means "this camera really has no zones" and is safe to build a whole-list PUT on; **any non-2xx** (including the new 500 `... are unreadable ...`) means the zone list is unknown and the canvas must render an error and refuse to save, because `replace` deletes the key before writing. A failed load must not become an empty canvas.
2. **`services/api-gateway` needs no change** — topology's `http-rpc-exception.filter.ts` already carries `status: 500` and the message across the RPC hop and the gateway re-raises it. Stated only so nobody fixes it twice.
3. Runbook note (not written by me): if `GET /api/polygons` starts returning the new 500, recovery is `DELETE /api/polygons?cameraId=<id>` with no `id`, then redraw. The zones are unrecoverable either way — the deletion is now explicit instead of happening silently on the operator's next save.

## agent aa6391569e2658c62

# Findings 4 and 7 — api-gateway

Both hold. Both fixed. Neither fix is the blanket version Codex's wording would have produced. Report also written to `C:/Users/rahul/.claude/jobs/601c7091/tmp/gateway-whep-ws.md`.

## FINDING 4 (WHEP Location) — HOLDS, fixed

`E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/services/api-gateway/src/api/mobile/mobile-live.service.ts`

Codex is right. The track-6 change only guarded `rawLocation && !location` — an upstream that answers the session-creating POST with **201 and no Location header at all** still returned 201 to the phone with `location: undefined`. Exactly the defect the change claimed to close: a session the phone believes exists, with no address to PATCH ICE onto and none to DELETE.

The previous author's caution was also right, and a blanket throw would have been a new bug. WHEP requires a Location only on the verb that CREATES the session; PATCH (trickle ICE) and DELETE answer 204 with none, legitimately. New guard is scoped to POST **and** a successful upstream status, so an upstream 404 passes through with its own status instead of a masking 502:

```ts
if (request.method === 'POST' && upstream.ok && !location) {
  throw new BadGatewayException(
    'mobile WHEP upstream created a session without a location',
  );
}
```

## FINDING 7 (silent revocation drop) — HOLDS, AND IS WORSE THAN REPORTED

`services/api-gateway/src/ws/realtime-ws.service.ts`

**The websocket revocation path has never worked at all, in any deployment.** The handler required `event.kind === 'revocation'` with raw `sid`/`jti`. The only publisher on that channel is `SessionRevocationsService.publishAccelerationHint` (`services/iam/src/domain/session-revocations.service.ts:224-235`), which publishes a `LiveReaderSecurityEvent` — keyed by **`type`**, carrying session ids only as **`sidHash`/`jtiHash`** sha256 digests, never raw. `kind: 'revocation'` exists nowhere in the repo except this file's own type declaration and its own comparison. Repo-wide grep for `iam:revocations`/`IAM_REVOCATION_CHANNEL` returns only the IAM publisher, this subscriber, and `.env.vm.example:488`. So every real revocation hit `kind !== 'revocation'` and returned in silence: revoking an operator has never closed their live socket, and nothing said so.

Fix: understand the envelope actually published, and log every envelope that cannot be acted on. `session-revoked.v1` closes clients whose sha256 of `sessionSid`/`sessionJti` matches (helper mirrors `opaqueSecurityHash`, cross-referenced by comment on both sides); `tenant-sessions-revoked.v1` closes the whole tenant; `principal-authorization-invalidated.v1` closes nothing **silently on purpose** (permission reduction, socket holds no permission, every request re-resolves — warning would be per-event noise); legacy raw shape still accepted so a mixed-version rollout cannot reopen it; missing tenant, no session identifier, or unhandled type now `logger.warn` naming the type and saying no socket was closed.

The spec file had **zero** coverage of `handleRevocationEvent` before.

### Not fixed here — for the owner / another lane
- Whether the ws `sessionSid` (OIDC `sid` from the ws ticket, `main.ts:267,:308`) is byte-identical to the `sid` IAM hashes at `session-revocations.service.ts:189` cannot be proven from source. If they differ the hash still will not match. Settling it needs one live check: revoke a session with a websocket open, confirm close code 4003.
- `opaqueSecurityHash` and the three event-type names are now duplicated across two services with no shared constant. Belongs in `libs/shared`. Outside my paths.

## Checks (verbatim)

```
npx pnpm@9.12.3 --filter @veyviz/api-gateway build
> nest build
(no errors)

npx pnpm@9.12.3 --filter @veyviz/api-gateway test
Test Suites: 109 passed, 109 total
Tests:       762 passed, 762 total
Time:        159.68 s
```
Baseline 109/756 → 762 = 756 + 6 new (2 WHEP, 4 revocation). No suite lost.
```
npx prettier --write <4 changed files>        -> All files formatted correctly
npx eslint --max-warnings=0 <4 changed files> -> No issues found
```

## Mutation proof

WHEP mutation A — disable the new throw (`if (false && request.method === 'POST' ...)`):
```
● MobileLiveService › fails a created WHEP session that carries no location at all
Tests: 1 failed, 20 passed, 21 total
```
WHEP mutation B — the blanket version Codex's wording implies (`if (!location)`):
```
● MobileLiveService › leaves a PATCH and a failed POST alone when they carry no location
● MobileLiveService › returns a WHEP response unchanged when the upstream sends no location
Tests: 2 failed, 19 passed, 21 total
```
Revocation — restore the old bail (`if (event.kind !== 'revocation') return;`):
```
● RealtimeWsService › closes the revoked session websocket from a hashed IAM revocation event
● RealtimeWsService › closes every websocket in the tenant when all its sessions are revoked
● RealtimeWsService › warns rather than silently dropping a revocation it cannot act on
Tests: 3 failed, 7 passed, 10 total
```
The fourth new test (principal invalidation closes nothing, silently) correctly still passes under that mutation — it guards over-reach, not the fix. Restored after each mutation; both spec files re-run green, 31/31.

## Files changed (all inside services/api-gateway/**, not committed)

- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/services/api-gateway/src/api/mobile/mobile-live.service.ts`
- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/services/api-gateway/src/api/mobile/mobile-live.service.spec.ts`
- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/services/api-gateway/src/ws/realtime-ws.service.ts`
- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/services/api-gateway/src/ws/realtime-ws.service.spec.ts`

