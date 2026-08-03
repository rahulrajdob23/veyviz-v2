# FINDING 2 (High) — VideoCanvasOverlay zone-save guard race

## Does it hold? YES.

Evidence read at HEAD `c8796675`:

- `apps/web/components/drawing/VideoCanvasOverlay.tsx:1010` — `const [roisLoadFailed, setRoisLoadFailed] = useState(false);`
- `:1018` — `const [, setLoadingRois] = useState(false);` — the loading value is discarded, confirmed by
  grep: the only references anywhere are `setLoadingRois` at `:1857`, `:1869`, `:1910`. Nothing can
  gate on "a read is in flight".
- The load effect at `:1846` does **not** reset `roisLoadFailed` when it begins, and does **not**
  clear `rois` when it begins (it only clears them in the no-camera early-return branch). It writes
  the flag only at `:1868`, `:1890`, `:1905` — all of them *after* `await getPolygonsSnapshot(...)`.
- `persistRois:2662` reads `roisLoadFailed` and PUTs `/web-api/polygons` with `cameraId: cameraKey`.

So the exact sequence Codex describes is real: camera A read succeeds → `roisLoadFailed=false`,
`rois=[A's zones]`. Operator selects camera B → effect re-runs, read in flight, **`roisLoadFailed` is
still `false` and `rois` is still A's zones**. A replace issued in that window writes A's zones (or an
empty list) onto camera B, and the guard says yes.

Codex's note that the added test is weak also holds: `apps/web/lib/failed-read-is-not-empty.spec.ts:49-61`
only asserted `if (roisLoadFailed) {` appears earlier in the file text than `method: 'PUT'`. That is
true both before and after the race exists.

## What I changed

Root cause is that a boolean cannot answer "which camera do the zones on screen belong to". Replaced
it with the camera key.

1. **New** `apps/web/lib/zone-save-guard.ts` (21 lines) — `ZonesReadForCamera = string | null`,
   `ZONES_NOT_READ`, `zonesReadFrom(cameraKey, gotZones)`, `canReplaceCameraZones(readForCamera, cameraKey)`.
   Extracted so the sequence is runnable in a test; `apps/web` cannot render components in this
   checkout (no `next`, no `@testing-library`, jest `testMatch` is `**/*.spec.ts` on `testEnvironment: node`).
2. `VideoCanvasOverlay.tsx` — `roisLoadFailed: boolean` → `roisReadForCamera: ZonesReadForCamera`.
   - Re-armed to `ZONES_NOT_READ` **synchronously in the effect body, before `const loadRois`**, i.e.
     before the first `await`. Also re-armed in the no-camera / rtsp early-return branch.
   - Set to `zonesReadFrom(cameraKey, …)` on the offline-snapshot, success and catch paths — same
     "a stored snapshot counts as read" semantics as before, now tied to the camera it was read for.
   - `persistRois` guard is now `if (!canReplaceCameraZones(roisReadForCamera, cameraKey))`, same
     toast, same `'blocked'` return, dep list updated.
   - Deleted the dead `const [, setLoadingRois] = useState(false)` and its three setter calls (no
     reader existed; the re-arm now carries the in-flight meaning).

Diff: `VideoCanvasOverlay.tsx` +21/−12, `failed-read-is-not-empty.spec.ts` +52/−7, one new 21-line file.
No line-ending inflation.

## Test

`apps/web/lib/failed-read-is-not-empty.spec.ts` now has two halves:

- **Sequence (new `describe`, 3 tests)** — drives the real guard functions through the actual
  sequence: A read ok → savable to A; select B, read in flight → **not** savable to B; B's read fails
  → not savable; B's read lands → savable. Plus "A's zones are never savable to B" and the empty-key case.
- **Race-aware structural check** — slices the load effect out of the component source
  (`const cameraKey = resolveCameraKey(selectedCameraId);` … `void loadRois();`) and asserts the
  re-arm `setRoisReadForCamera(ZONES_NOT_READ);` appears **before the first `await`** in that slice.
  This is the half that catches a revert; a pure-function test cannot see it. Stated plainly: it is
  still a source-text assertion, but it is an ordering assertion inside the effect, not a
  whole-file "guard appears somewhere above the PUT".

### Mutation proof 1 — revert the re-arm (move it after `await getPolygonsSnapshot`)

```
FAIL lib/failed-read-is-not-empty.spec.ts
  × the zone editor refuses to save zones it never managed to read (2 ms)
    expect(received).toBeLessThan(expected)
    Expected: < 140
    Received:   191
    > 101 |     expect(loadEffect.indexOf('setRoisReadForCamera(ZONES_NOT_READ);')).toBeLessThan(
Tests: 1 failed, 8 passed, 9 total
```

Exactly the new assertion, nothing else.

### Mutation proof 2 — break the predicate (`readForCamera !== ZONES_NOT_READ` instead of `=== cameraKey`)

```
FAIL lib/failed-read-is-not-empty.spec.ts
  × never lets one camera zones be written onto another (50 ms)
    expect(received).toBe(expected) // Object.is equality
    Expected: false
    Received: true
    > 27 |     expect(canReplaceCameraZones(zonesReadFrom('cam-a', true), 'cam-b')).toBe(false);
Tests: 1 failed, 8 passed, 9 total
```

### Restored — green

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

(jest and ts-jest ARE installed in `apps/web`, so this suite runs here even though `next` is missing.
ts-jest type-checks the spec and the new lib module against the real `apps/web/tsconfig.json`.)

## Verbatim check output

```
$ node tools/i18n/check-hardcoded-ui-strings.mjs
hardcoded exit=0            (no output)

$ node tools/i18n/check-arabic-locales.mjs
arabic exit=0               (no output)

$ npx prettier --check lib/zone-save-guard.ts lib/failed-read-is-not-empty.spec.ts components/drawing/VideoCanvasOverlay.tsx
Checking formatting...
All matched files use Prettier code style!
prettier exit=0

$ npx pnpm@9.12.3 exec eslint --max-warnings=0 lib/zone-save-guard.ts lib/failed-read-is-not-empty.spec.ts components/drawing/VideoCanvasOverlay.tsx
Pages directory cannot be found at . If using a custom path, please configure with the `no-html-link-for-pages` rule in your eslint config file.
eslint exit=0

$ npx tsc --noEmit --noResolve --jsx preserve --target es2020 --moduleResolution node --module esnext <the three files>
tsc exit=2 — 47 errors, ALL of them artefacts of --noResolve:
  37 x TS2307 "Cannot find module …" / TS1259 (every import in the file)
  10 x missing lib/@types under --noResolve: TS2550 replaceAll (line 605, pre-existing),
       TS2580 process (lines 1973/2002/2070, pre-existing), TS2304 __dirname (spec),
       5 in @types/react itself (TrustedHTML, HTMLWebViewElement).
Zero errors attributable to the edit.
```

**Gates I could NOT run:** `pnpm --filter @veyviz/web build | lint | test` (no `next` installed — the
`lint` script is `next lint`; `eslint` was invoked directly instead). No real full-project typecheck
is possible for `.tsx` in this checkout. No browser/render test of the component.

## Outside my paths — what the server must send for the two halves to meet

My guard treats **HTTP 200 with an empty array as a genuine "this camera has no zones"** and permits
the replace. So for `services/topology` `polygons.service.ts` (another agent's file), the contract I
need is one of these, in order of preference:

1. **Best, and needs zero further web change:** a read the server could not complete must return a
   **non-2xx** status. `VideoCanvasOverlay.tsx:1878` already throws on `!response.ok`, which now lands
   in the catch and sets `ZONES_NOT_READ` → replace blocked, "zones could not be loaded" toast shown.
   Corrupt/undecodable stored zones must NOT be silently dropped into a 200 `[]`.
2. If the status must stay 200, add an **additive** field on the payload — e.g.
   `{ items: [...], completeness: 'unavailable' }`, matching the vocabulary
   `mobile-experience` already uses. That needs a small extra web change (currently the response is
   read only as `payload.items ?? payload.data`); tell me and I will wire it.

A partial result (some zones decoded, some dropped) is the dangerous middle case: it must not be
returned as a plain 200 list, because the client will then happily PUT the survivors back and the
dropped ones are gone for good.

## Also found in my file, NOT fixed — please decide

1. **`persistRois` has exactly one caller: `handleClear` (`:3087`).** It is the only PUT to
   `/web-api/polygons` in `apps/web`. There is no "Save zones" button on that path at all — the Save
   button goes through the calibration draft/publish endpoints. So the guard I fixed protects Clear,
   which is narrower than the finding implies.
2. **The same defect is live on the calibration lane, and that is the path the operator actually
   presses.** `handleSaveCalibrationDraft:2850` builds the draft from the `rois` state via
   `buildCalibrationDraft` and whole-replaces the camera's geometry, with **no read-completeness
   guard of any kind**. `rois` has two sources: the polygons read, and the calibration read at
   `:1930`. The calibration read's `.catch` (`:1965`) does **not** clear `rois`, so a failed
   calibration read for camera B leaves camera A's zones on screen and Save Draft writes them to B.
   The correct fix is a second `calibrationReadForCamera` gate (null at effect start, set to
   `calibrationRegistryId` in `.then` — including the legitimate "no calibration exists" branch —
   left null in `.catch`), applied to `handleSaveCalibrationDraft` and the publish path. I did not
   do it: it is a distinct finding Codex did not raise, it interacts with `calibrationGeometryActiveRef`
   and with which of the two reads owns `rois`, and I cannot render-test the component here. A wrong
   guard would block legitimate calibration saves.
3. **`handleClear` empties the canvas before calling `persistRois`, so when the guard blocks, the
   screen shows zero zones for a camera that still has zones** on the server. The toast explains it,
   but the canvas is now lying. Fix is to snapshot `rois` and restore on `'blocked'`; I left it
   because it also clears `currentPoints`/`selectedRoiId` and sets `calibrationDirty`, and a partial
   restore would be its own inconsistency.
