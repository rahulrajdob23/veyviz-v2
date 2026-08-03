# T6 fix round — independent Codex RE-review (findings 1-9)

Status: COMPLETE. Verdict: **CHANGES REQUIRED — CLOSED 4 / NARROWED 5 / UNCHANGED 0**.

## Setup
- Reviewer: OpenAI Codex CLI, model `gpt-5.6-sol`, provider openai, sandbox `read-only`, reasoning effort `xhigh` (accepted first try, no fallback).
- Workdir: `E:\Quadbridge\Veyviz\Veyviz_mobile_appeyviz-mobile-app-v1`
- Prompt file: `C:/Users/rahul/.claude/jobs/601c7091/tmp/t6b-review-codex-prompt.txt`
- Raw stdout (verbatim, 1.9 MB): `C:/Users/rahul/.claude/jobs/601c7091/tmp/t6b-codex-raw.log`
- Final-answer extract: `C:/Users/rahul/.claude/jobs/601c7091/tmp/t6b-codex-after-marker.txt`
- Subject: UNCOMMITTED working tree — 20 tracked modifications + 2 untracked files (`apps/web/lib/zone-save-guard.ts`, `services/topology/src/services/polygons.service.spec.ts`).
- Base: commit `c8796675`. Source files at HEAD (`41117037`) are identical to `c8796675` for every file under review; the four commits since touch only docs/logs and one unrelated deploy script.
- Tokens used: 418,970.

## Command run
```
codex exec --sandbox read-only -m gpt-5.6-sol -c model_reasoning_effort="xhigh" < C:/Users/rahul/.claude/jobs/601c7091/tmp/t6b-review-codex-prompt.txt
```

## What I changed
Nothing. This agent is a review driver only. No source file edited, no gate run, no finding of my own. Everything below is Codex verbatim.

---

## Codex verbatim output (final message)

## Q1. Finding verdicts

1. **NARROWED** — The first failed load eventually produces 503 through `assertSubscriptionConfigLoaded` at `services/integration-dispatcher/src/main.mjs:158-159`. But cold start still initializes `"healthy: true"` at `main.mjs:87`, then executes `"startHealthServer();"` before `"await runOnce(db, redis);"` at `main.mjs:189-194`. During that first RPC/timeout window, `/health` still returns 200 via `main.mjs:137`. The window shrank; it did not disappear.

2. **NARROWED** — Camera switching is now blocked with `"setRoisReadForCamera(ZONES_NOT_READ);"` at `apps/web/components/drawing/VideoCanvasOverlay.tsx:1864-1866`. But after any server failure, including topology corruption, a cached snapshot reauthorizes writes: `"setRoisReadForCamera(zonesReadFrom(cameraKey, Boolean(snapshot)))"` at `VideoCanvasOverlay.tsx:1910-1916`. That snapshot path can still permit Clear/Save to overwrite authoritative server data.

3. **NARROWED** — Syntactically corrupt JSON now triggers an error at `services/topology/src/services/polygons.service.ts:95-98`. Semantic validation remains shallow:

   > `if (!parsed?.id || !Array.isArray(parsed.points)) return null;`  
   > `return parsed as Roi;`

   at `polygons.service.ts:188-195`. Invalid IDs and malformed point elements therefore return 200 as a confident `Roi`. The browser silently removes invalid points at `VideoCanvasOverlay.tsx:803-813`, generates a replacement ID at `VideoCanvasOverlay.tsx:815-818`, and marks the read successful at `VideoCanvasOverlay.tsx:1900`. A later replacement deletes Redis before validating those normalized ROIs at `polygons.service.ts:112-120`.

4. **CLOSED** — Successful POST is now explicitly rejected without a Location:

   > `if (request.method === 'POST' && upstream.ok && !location) {`  
   > `throw new BadGatewayException(...)`

   at `services/api-gateway/src/api/mobile/mobile-live.service.ts:379-382`. PATCH, DELETE, and failed POST responses are outside that condition.

5. **NARROWED** — The watchlist service emits `"availability: 'unavailable'"` at `services/watchlist/src/services/watchlist.service.ts:394-397`, but the web screen checks only `"if (firstFace?.url)"` and otherwise renders initials at `apps/web/components/watchlist/watchlist-workspace.tsx:191-205`; Forensics does the same at `apps/web/components/forensics/forensics-workspace.tsx:236-250`. Additionally, when the bucket or storage signer is disabled, the service returns the original people untouched at `watchlist.service.ts:364-367`, so no marker is emitted on that signing-unavailable path.

6. **CLOSED** — Read rejection now becomes fail-closed `immediately` plus `unreadable: true` at `apps/mobile/src/redesign-v2/more/settingsModel.ts:87-99`. A failed write returns false at `settingsModel.ts:104-116`, and the screen performs:

   > `setUnlockDelay(previous);`  
   > `Alert.alert(...)`

   at `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:155-163`. The unreadable warning is rendered at `SettingsScreen.tsx:300-311`.

7. **NARROWED** — The three named cases now warn at `services/api-gateway/src/ws/realtime-ws.service.ts:329-357`. But the wire is still asserted as trusted with `"JSON.parse(value) as T"` at `realtime-ws.service.ts:390-393`, and hashes are checked only for nonempty strings at `realtime-ws.service.ts:349-357`. IAM’s real contract requires `^sha256:[a-f0-9]{64}$` at `services/iam/src/domain/live-reader-security-event.ts:43,149-152`. A well-typed but malformed hash therefore passes validation, matches no socket at `realtime-ws.service.ts:365-370`, and returns silently. Principal-authorization invalidation is also explicitly ignored at `realtime-ws.service.ts:327-328`.

8. **CLOSED** — Site lookup rejection is preserved by `"const sitesPromise = ... this.sites(request)"` at `services/mobile-experience/src/mobile-experience.service.ts:663-669`, remains contained by `Promise.allSettled` at `mobile-experience.service.ts:679-690`, and emits `"site_timezone_unavailable"` at `mobile-experience.service.ts:722-733`.

9. **CLOSED** — Shutdown now sets the lifecycle latch at `services/analytics/src/services/analytics.service.ts:499-506`. Both retry entry and late successful connection check it at `analytics.service.ts:431-445`, while failed connections cannot schedule another retry after destruction at `analytics.service.ts:486-495`.

## Q2. New defects

Yes. The dispatcher fix introduces a recovery-latch defect.

A first config failure assigns `lastFailureReason` and sets health false at `services/integration-dispatcher/src/main.mjs:198-203`. A later successful nonempty config load does not clear that reason. The main loop restores health only under `"if (!status.lastFailureReason)"` at `main.mjs:194-197`, while `markSuccess` updates success metadata but never clears the reason at `services/integration-dispatcher/src/lib.mjs:241-267`. Only the special zero-subscription branch directly restores health at `main.mjs:179-181`. Consequently, a transient cold-start config outage followed by a valid nonempty configuration can leave the dispatcher returning 503 indefinitely.

The requested special checks found no additional newly introduced broad-takedown or over-strict WHEP regression:

- Topology corruption throws within the request-scoped `polygons.list` message handler at `services/topology/src/domains/topology/topology.controller.ts:141-143`; the web proxy preserves the non-2xx status at `apps/web/app/web-api/polygons/route.ts:46-50`.
- Realtime handler rejections are caught and logged at `realtime-ws.service.ts:137-142`.
- WHEP validation is restricted to successful POST at `mobile-live.service.ts:379`; PATCH and failed POST remain accepted, covered at `mobile-live.service.spec.ts:690`.
- The topology `as Roi` at `polygons.service.ts:194` and realtime `as T` at `realtime-ws.service.ts:392` are real unvalidated-wire defects, but the cast sites predate this round. This round relies on them and therefore fails to close findings 3 and 7.

## Q3. Topology/web zone contract

They do not meet.

End-to-end trace:

1. Topology collects a local `unreadable: string[]` at `services/topology/src/services/polygons.service.ts:76-84`. It emits no completeness field; its only signal is an exception at `polygons.service.ts:95-98`.

2. API Gateway treats the result as `unknown` at `services/api-gateway/src/api/polygons/polygons.service.ts:41-46`, and the controller returns it directly at `polygons.controller.ts:51-59`.

3. The web proxy preserves the error status at `apps/web/app/web-api/polygons/route.ts:46-50`.

4. The canvas converts non-OK into a thrown error at `apps/web/components/drawing/VideoCanvasOverlay.tsx:1886-1891`.

5. Its catch then discards that incompleteness meaning. If any snapshot exists, it executes `"zonesReadFrom(cameraKey, Boolean(snapshot))"` at `VideoCanvasOverlay.tsx:1910-1916`.

6. The untracked guard has no authoritative/incomplete field. `ZonesReadForCamera` is only `string | null` at `apps/web/lib/zone-save-guard.ts:7-10`; authorization is merely camera-key equality at `zone-save-guard.ts:16-20`.

Thus:

- No snapshot: writes remain blocked.
- Snapshot present: a topology corruption 500 becomes “this camera’s zones were read,” and PUT is permitted at `VideoCanvasOverlay.tsx:2671-2677,2692-2697`.
- Semantic corruption that passes the server’s `as Roi` cast never produces an error at all; the browser normalizes it and sets the same success flag at `VideoCanvasOverlay.tsx:1893-1900`.

The server assumed an error would keep the browser blocked. The browser assumed a cached snapshot could supersede any server error. There is no shared incompleteness field.

## Q4. Watchlist availability marker trace

The marker does not survive semantically to a screen.

- Watchlist service: list/create/get/update/snapshot/change paths all call `withSignedAttachments` at `services/watchlist/src/services/watchlist.service.ts:64-72,82-97,114-120,162-183`. Signing failure produces `{ url: '', availability: 'unavailable' }` at `watchlist.service.ts:394-416`.

- Shared contract: `WatchlistAttachment` has no `availability` member at `libs/shared/src/types.ts:236-244`, and `WatchlistPerson.attachments` uses that incomplete type at `types.ts:262-270`.

- API Gateway: `sendWatchlist<TResponse>` forwards the runtime object without a projection at `services/api-gateway/src/api/watchlist/watchlist.service.ts:48-70`; list/get call it directly at `watchlist.service.ts:73-102`. The controller also returns it directly at `services/api-gateway/src/api/watchlist/watchlist.controller.ts:37-40,92-95`. The marker survives this layer at runtime.

- Web data loader: `normalizeArray<T>` performs unchecked casts but preserves object properties at `apps/web/hooks/use-mock-data.ts:75-82`; the watchlist path uses it at `use-mock-data.ts:951-960`. Thus the marker still exists at runtime.

- Web screens: both consumers ignore `availability`. Watchlist falls back to initials when `url === ''` at `watchlist-workspace.tsx:191-205`; Forensics does so at `forensics-workspace.tsx:236-250`. This restores the original “no photo” presentation.

- Mobile Experience/mobile: there is no watchlist-person attachment list in this path. Mobile Experience’s strict projected alert carries `typeKey`, `watchlistPersonName`, and alert evidence booleans, but no watchlist attachment or availability field at `services/mobile-experience/src/contracts.ts:420-452`; its projection maps only the name at `services/mobile-experience/src/projection.ts:114-129`. Mobile documents that same restricted alert contract at `apps/mobile/src/redesign-v2/alerts/alertDetailProjection.ts:9-15` and consumes only the person name/evidence booleans at `alertDetailProjection.ts:127-131`. Therefore the marker never reaches a mobile screen.

## Q5. Tests

No logical test was deleted. The watchlist signing test was renamed, not removed, at `services/watchlist/src/services/watchlist.service.spec.ts:311-348`. No assertion was loosened to `anything`, `toBeDefined`, or equivalent, and no `not.` was removed.

The old zone source-string checks were replaced by the more specific per-camera guard and pre-first-`await` ordering assertions at `apps/web/lib/failed-read-is-not-empty.spec.ts:81-103`. That local assertion became stronger, although it still misses the cached-snapshot/server-500 path.

With each new test retained and the corresponding production fix reverted:

| New tests | Revert result |
|---|---|
| Settings tests at `settingsModel.contract.test.mjs:104,111,120,137,157,172,190` | All seven fail. Tests at 172 and 190 are source-shape tests; line 190 does not prove that a successful settings change updates the already-mounted root hook. |
| Zone guard tests at `failed-read-is-not-empty.spec.ts:9,26,30` | All three fail on full revert. They test the helper only; none covers server 500 plus an existing snapshot. |
| Analytics shutdown test at `analytics-redis-retry.spec.ts:96` | Fails. |
| WHEP tests at `mobile-live.service.spec.ts:666,690` | Line 666 fails; line 690 passes and is a regression guard for pre-existing PATCH/error behavior. |
| Realtime tests at `realtime-ws.service.spec.ts:196,225,247,278` | Lines 196, 225, and 247 fail. Line 278 passes and pins the pre-existing silent principal-invalidation behavior. |
| Dispatcher tests at `lib.test.mjs:1043,1073` | Both fail. Neither exercises the initial 200 window or recovery after a transient first failure. |
| Mobile Experience tests at `mobile-experience.service.spec.ts:1790,1805` | Line 1790 fails; line 1805 passes and pins the normal success path. |
| Topology tests at `polygons.service.spec.ts:33,37,43,51` | Lines 33 and 37 pass; lines 43 and 51 fail. The “readable” fixture uses tuple points at `polygons.service.spec.ts:20-30`, which the browser rejects as points at `VideoCanvasOverlay.tsx:803-813`; it therefore blesses a cross-layer-invalid ROI. |

Watchlist added assertions rather than new tests: the successful-sign marker check at `watchlist.service.spec.ts:270-274` passes on revert, while the unavailable-marker checks at `watchlist.service.spec.ts:306-308,345-347` fail.

Overall: 25 new tests; 20 would fail on full fix reversion, while 5 only pin existing/happy-path behavior.

## Q6. Churn-only files

None. Both `git diff -w --name-only` and `git diff --ignore-space-at-eol --name-only` still list all 20 tracked modified files, and `git diff --check` is clean. The two untracked files are substantive: executable guard functions at `apps/web/lib/zone-save-guard.ts:12-20` and a test suite at `services/topology/src/services/polygons.service.spec.ts:13-56`.

CHANGES REQUIRED — CLOSED 4 / NARROWED 5 / UNCHANGED 0.
