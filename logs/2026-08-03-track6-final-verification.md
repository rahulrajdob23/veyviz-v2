# Final independent verification — track 6 error handling

Verifier: independent agent, no lease. HEAD `34b0340f` (branch `codex/product-readiness-integration`).
Baseline commit named in the brief, `db851c3e`, is an ancestor of HEAD — confirmed with
`git merge-base --is-ancestor`. Four deploy commits landed between them
(`a950bd50`, `d5ffa6e8`, `479208a2`, `2e5c49a0`, `34b0340f`); none touch the services under test.

Nothing committed. Nothing pushed. No deploy. `NOT_READY` unchanged.

---

## 1. What I changed (formatting repair only — the whole of my edit budget)

### a. Six files failed `prettier --check`, including two rewritten to CRLF

`npx prettier --check` over all 45 changed/untracked files, before any edit:

```
Checking formatting...
[warn] apps/web/lib/failed-read-is-not-empty.spec.ts
[warn] services/alerts/src/app.service.ts
[warn] services/api-gateway/src/api/iam/iam.controller.spec.ts
[warn] services/api-gateway/src/api/iam/iam.controller.ts
[warn] services/api-gateway/src/auth/iam-authorization-revocation-subscriber.service.ts
[warn] services/api-gateway/src/auth/iam-authorization-revocation-subscriber.service.spec.ts
[warn] Code style issues found in 6 files. Run Prettier with --write to fix.
```

Line-ending scan across every changed file found exactly three CRLF files:

```
services/api-gateway/src/api/iam/iam.controller.spec.ts:  crlf=249 lf=249 bom=False
services/api-gateway/src/api/iam/iam.controller.ts:       crlf=460 lf=460 bom=True
services/api-gateway/src/auth/iam-authorization-revocation-subscriber.service.spec.ts: crlf=124 lf=124 bom=False
```

The HEAD versions of both tracked IAM files are pure LF (`crlf: 0`). The BOM on
`iam.controller.ts` is pre-existing in the HEAD blob, not new. `prettier.config.mjs` sets
`endOfLine: 'lf'`, so `--write` normalised them.

Ran `prettier --write` on those six. Result:

```
Checking formatting...
All matched files use Prettier code style!
```

Effect on the diff: **1490 insertions / 807 deletions → 900 insertions / 211 deletions.**
The IAM controller collapsed from 919 phantom whitespace lines to its real change:

```
services/api-gateway/src/api/iam/iam.controller.ts  | 15 +++++++-------
services/api-gateway/src/api/iam/iam.controller.spec.ts | 26 +++++++++++++++++++++-
```

The real IAM change is the `/iam/me` fix Codex approved: a request with no authenticated
principal used to return **200 with empty roles/permissions/scopedPermissions**, which every
consumer reads as "this operator is allowed nothing" and hides every screen — indistinguishable
from a real account with no grants. It now throws `UnauthorizedException`.

### b. Three committed generated files were CRLF on disk and broke `architecture:guardrails`

`pnpm run architecture:guardrails` failed at a step the brief did **not** predict:

```
database env reference check FAILED
- Generated database env reference is stale: docs/architecture/generated/service-database-env.example
- Generated database env reference is stale: docs/architecture/generated/service-database-env-reference.md
- Generated database env reference is stale: artifacts/architecture/latest/service-database-env-reference.json
```

I proved this was NOT caused by track 6 by creating a clean detached worktree at HEAD
(`git worktree add --detach C:/veyviz-headcheck HEAD`) and running the same checker there:

```
database env reference check PASSED
- services: 14
- required env keys: 84
- generated files: 3
```

Cause: those three files are fully CRLF in this working copy (`crlf=120/282/654`,
`lf` identical), while the committed blobs are LF. `git status` reported them clean because
the index stat cache still matched — the files are dated **2026-07-18 19:47**, so this is a
host-checkout artifact weeks older than this session, not tonight's work. The generator
produces LF, the checker compares against the CRLF file, mismatch.

Repair: normalised CRLF→LF, verified byte-exact against HEAD before and after —

```
docs/.../service-database-env.example          normalized-sha1: 43c9a2f6... == HEAD blob 43c9a2f6...
docs/.../service-database-env-reference.md      normalized-sha1: 8e520a74... == HEAD blob 8e520a74...
artifacts/.../service-database-env-reference.json normalized-sha1: 846e47f3... == HEAD blob 846e47f3...
```

Zero content change; the files now match their committed bytes exactly and the tree is clean
for them. This is the second half of my formatting-repair budget and nothing else.

**No source file was edited by me. No behaviour was changed by me.**

---

## 2. Gate output, verbatim

### `pnpm --filter @veyviz/api-gateway build`
```
> @veyviz/api-gateway@0.0.1 build
> nest build
BUILD EXIT=0
```

### `pnpm --filter @veyviz/api-gateway test`
```
Test Suites: 109 passed, 109 total
Tests:       756 passed, 756 total
Snapshots:   0 total
Time:        103.172 s
EXIT=0
```

### Service suites
```
alerts             EXIT=0   Test Suites: 32 passed, 32 total   Tests: 186 passed, 186 total
analytics          EXIT=0   Test Suites: 22 passed, 22 total   Tests: 230 passed, 230 total
topology           EXIT=0   Test Suites: 25 passed, 25 total   Tests:  99 passed,  99 total
mobile-experience  EXIT=0   Test Suites: 11 passed, 11 total   Tests: 133 passed, 133 total
recordings         EXIT=0   Test Suites: 17 passed, 17 total   Tests: 105 passed, 105 total
watchlist          EXIT=0   Test Suites:  8 passed,  8 total   Tests:  68 passed,  68 total
forensics          EXIT=0   Test Suites: 18 passed, 18 total   Tests:  84 passed,  84 total
```
(forensics not on the requested list; run because a new spec file landed there.)

### Mobile contract suite
```
cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"
EXIT=0
tests 583   suites 0   pass 583   fail 0   cancelled 0   skipped 0   todo 0
duration_ms 5162.9409
```

### Mobile design gates
```
node tools/checkV2Tokens.mjs     TOKENS EXIT=0
node tools/checkV2Contrast.mjs   CONTRAST EXIT=0
```

### `pnpm run contracts:check`
```
Architecture inventory written to artifacts/architecture/latest
Internal command catalog is current.
- commands: 285
- commands with handlers: 282
- commands with gateway senders: 60
CONTRACTS EXIT=0
```

### `pnpm run check:i18n`
```
> check:i18n:arabic  -> node tools/i18n/check-arabic-locales.mjs
> check:i18n:hardcoded-ui -> node tools/i18n/check-hardcoded-ui-strings.mjs
I18N EXIT=0
```

### `prettier --check` over all 45 changed files (after repair)
```
All matched files use Prettier code style!
PRETTIER EXIT=0
```

### `eslint --max-warnings=0` over every changed file
```
services + tools (32 files, excluding integration-dispatcher/src/main.mjs)  ESLINT EXIT=0
apps/web + apps/mobile changed files (12 files)                            ESLINT EXIT=0
```

One eslint failure, **proven pre-existing**:
```
services/integration-dispatcher/src/main.mjs
  1:1  error  Parsing error: 'import' and 'export' may appear only with 'sourceType: module'
```
I copied the HEAD version of that same file to `main.HEADCHECK.mjs` and linted it — identical
error. The root `.eslintrc.cjs` has no `sourceType: module` override for `services/**/*.mjs`.
Not caused by track 6. Temp file deleted.

### Builds of every other touched service
```
alerts             BUILD OK
topology           BUILD OK
watchlist          BUILD OK
forensics          BUILD OK
mobile-experience  BUILD OK
analytics          BUILD FAIL  (pre-existing, see below)
```

analytics fails in its `prebuild`, which builds `libs/contracts`:
```
src/direct-feed-ticket.ts(1,45): error TS2307: Cannot find module 'node:crypto' or its
corresponding type declarations.
```
`libs/` is untouched in this working tree (`git status --porcelain -- libs/` is empty) and
`libs/contracts/node_modules` contains only `typescript` and `zod` — **no `@types/node`**.
Same incomplete-install class as apps/web and apps/mobile. Analytics itself compiles clean:
```
cd services/analytics && npx tsc -p tsconfig.build.json --noEmit
TSC EXIT=0
```

---

## 3. Gates that could not run, and the proof they could not

- **`apps/web` — `next lint` / `next build` / jest.** `apps/web/node_modules/next` does not
  exist. 32 entries in `apps/web/node_modules`.
- **`apps/mobile` — `tsc --noEmit` and `test:render`.** `apps/mobile/node_modules/@react-navigation`
  does not exist. I ran the typecheck anyway to see what it says: **93 errors, exit 2**, all
  TS2307 missing-module (`@react-navigation/native`, `@react-navigation/native-stack`,
  `react-native-gesture-handler`, `@expo-google-fonts/inter`), TS2339 on `WebSocket`/`URL`/
  `URLSearchParams` (missing DOM/expo types), TS7031 implicit-any cascading from those.
  The **only** two errors in the five changed mobile files are:
  ```
  src/redesign-v2/RedesignV2App.tsx(14,40): TS2307 Cannot find module 'react-native-gesture-handler'
  src/redesign-v2/RedesignV2App.tsx(22,8):  TS2307 Cannot find module '@expo-google-fonts/inter'
  ```
  and the RedesignV2App change is comment-only. Zero errors in the four other changed mobile
  files. Not fixed — the brief forbids a workspace reinstall, and it would break three service
  packages that are green today.
- **`architecture:guardrails`** still exits 1 after my repair, now on exactly the failure the
  brief predicted — see §4.

---

## 4. Pre-existing failure, confirmed identical before and after

`pnpm run architecture:guardrails` → `ARCH EXIT=1` at
`tools/architecture/check-reports-db-opt-in-source.test.mjs:26`:
```
expected: /from\s+'@veyviz\/shared'/
actual:   "...import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';..."
code: 'ERR_ASSERTION', operator: 'match'
```
Ran the same single test in the clean HEAD worktree — **byte-identical failure, same line, same
assertion, exit 1**. `services/reports/src/config/mongo.module.ts` is not in this working set.
Not chased, per the brief.

---

## 5. Test counts — nothing went down

| Package | Baseline (db851c3e) | Now | Delta | Named cause |
|---|---|---|---|---|
| api-gateway | 106 suites / 745 | **109 / 756** | +3 suites, +11 | new `tenant-labels.spec.ts`, `ws-ticket-store.spec.ts`, `iam-authorization-revocation-subscriber.service.spec.ts`, plus cases in `app-i18n.service.spec.ts`, `mobile-live.service.spec.ts`, `iam.controller.spec.ts` |
| alerts | 32 / 186 | **32 / 186** | 0 | logging-only changes, no new assertions |
| analytics | 21 / 228 | **22 / 230** | +1 suite, +2 | new `analytics-redis-retry.spec.ts` |
| topology | 96 tests | **25 / 99** | +3 | 3 new cases in `ai-camera-registry.service.spec.ts` |
| mobile-experience | 11 / 133 | **11 / 133** | 0 | logging-only change |
| recordings | 105 tests | **17 / 105** | 0 | untouched |
| watchlist | 67 tests | **8 / 68** | +1 | new signing-failure case |
| mobile contract | 581 | **583** | +2 | new `vehicleVisitDetail.contract.test.mjs` |
| forensics | (not baselined) | **18 / 84** | — | new `processor-config.service.spec.ts` |

**No count fell.** Every increase maps to a named new file or case.

---

## 6. Deleted files — the check that matters most

```
git status --porcelain | grep '^ D\|^D'       -> (empty)
git diff --diff-filter=D --name-only HEAD     -> (empty)
git diff --diff-filter=RC --name-status HEAD  -> (empty)
git diff --cached --name-only                 -> (empty)
```

**Zero deletions, zero renames, nothing staged.** There is no deletion to trace through
`deploy/`, `docker/`, `cloudbuild*.yaml`, `docker-compose*.yml`, `package.json` or
`tools/security/`. The tree is exactly 39 modified + 6 new untracked test files.

---

## 7. mTLS spot-check — `services/api-gateway/src/auth/mtls-certificate-status.service.ts`

Not in the changed set (landed in `a522beb5` / `e4ad223b`). Read it directly.

- **C1 closed.** `NOT_FOUND_REJECTION_MESSAGES` = `'active certificate not found'`,
  `'device not found'`, `'register the client first'` — all three now land on
  `UnauthorizedException`, so a deleted device or deleted service client is refused instead of
  being treated as an authority outage and admitted from cache for the grace window.
- **C2 closed.** `isAuthorityRefusal` returns true for `typeof status === 'number' && status >= 400
  && status < 500`. Any semantic 4xx fails closed with `UnauthorizedException`. Only 5xx and
  transport failures fall through to `ServiceUnavailableException` and the serve-stale path.
- **C3 closed for the shape that actually occurs.** `'internal service token'` is in
  `AUTHORITY_REFUSAL_MESSAGES`, so a half-applied token rotation reads as a refusal (401), not
  an outage. Also logged at ERROR, which is the only place an operator would learn of it.
- **The Nest-TCP trap is handled.** `readUpstreamError` takes only a **numeric** candidate as
  the status, from `getStatus()`, `status`, `statusCode`, `response.statusCode` — so Nest's
  `status: 'error'` string envelope cannot mask a numeric `statusCode` sitting beside it.

Ordering note (benign): `isConfirmedMissingCertificate` runs first and matches on message
substring, so a 401 whose message contains "device not found" classifies as missing-certificate.
Both branches throw `UnauthorizedException`, so it fails closed either way.

---

## 8. Findings I confirmed by hand in the diff — all still open, none is a break

I read all 900 changed lines. The work is sound and the comments are unusually honest.
Codex's `changes-required` findings that survive:

1. **WHEP: a 201 with NO `Location` header at all still passes through.**
   `mobile-live.service.ts:363` now throws `BadGatewayException` only when
   `rawLocation && !location` — i.e. when a Location was sent but could not be proxied. An
   upstream 201 that omits Location entirely still returns a created session the phone can
   never PATCH or DELETE. Codex's finding #4 stands; the change narrows the defect, it does
   not close it.

2. **Zone editor: the new save-guard is not armed during a camera load.**
   `VideoCanvasOverlay.tsx` — `const [, setLoadingRois] = useState(false)`; the loading value is
   **discarded**, so there is no "still loading" state to test. `roisLoadFailed` is only set at
   the *end* of a load, so during the window after a camera switch it holds the previous
   camera's `false` and Save is not blocked. Codex's finding #2 stands.

3. **`polygons.service.ts:162` still swallows zone corruption** — `parseRoi` returns `null` on a
   parse failure and `list()` filters nulls out, so a camera with corrupt zone records returns
   `200 []`. Combined with (2), the web guard reads that as a *successful* empty load and permits
   a whole-list PUT that would delete the camera's real zones. This is the one interaction I
   would raise with the owner first.

4. **Watchlist signing failure now renders as "no photo".** `watchlist.service.ts:377,:392` returns
   `url: ''` on a signing outage, which is byte-identical to the "attachment key is not valid for
   this tenant" branch. It is at least logged server-side now. Codex says do not restore the raw
   bucket URL (correct — it 403s and leaks object layout) but wants an explicit unavailable
   marker instead of an empty string. Owner call; the new test pins the empty-string shape.

5. **Fingerprint-timeout persistence untouched.** `SettingsScreen.tsx` and `RedesignV2App.tsx`
   changed **comments only** in this diff. The read failure still silently becomes `oneMinute` and
   the write failure is still swallowed after the chip has already moved. Codex's #6 stands.

6. **Semantically malformed realtime envelopes still drop silently.** `realtime-ws.service.ts`
   now logs *parse* failures, but `if (!envelope || envelope.kind !== 'forensics.search') return;`
   and the revocation equivalent still return with no log — a revoked operator's socket stays
   open. Codex's #7 stands.

7. **`mobile-experience.service.ts:667`** still has `this.sites(request).catch(() => [])`. That
   file is not in this changed set at all (only `mobile-push-device.service.ts` is), so #8 is
   untouched, not regressed.

Two behaviour changes I traced end-to-end and consider safe:

- **`forensics/processor-config.service.ts` now throws** instead of returning `undefined`. Its
  only caller is `forensics-dispatch.worker.ts:107`, inside a `try` whose catch at `:114` routes
  to `markDead` / `markRetry`. The task is held, not misrouted to whichever processor the
  deployment defaults to. Correct.
- **`ai-camera-registry.service.ts` `requireConnected()` now throws.** Only two callers
  (`cameras.service.ts:277` and `:335`), both already inside try/catch that now logs
  unconditionally. No unguarded caller anywhere in the repo.

One narrow residual I found myself, not in Codex's list:

- **`analytics.service.ts` retry could double-start consumers if the throw came from *after*
  `connect()`.** The retry re-enters `onModuleInit`, and consumers + both timers are created
  before the try block ends. In practice unreachable today: `refreshRegistry()` swallows its own
  errors and cannot throw, and the other post-connect statements are `void`-ed or cannot throw.
  The author's comment reasons this correctly. Worth a `ponytail:` note if that file is touched
  again.

---

## 9. State of the tree at the end

```
39 modified + 6 untracked = 45 entries. 0 deletions. 0 staged. 0 renames.
```

New untracked test files (all run and green):
```
apps/mobile/src/redesign-v2/insights/vehicleVisitDetail.contract.test.mjs
services/analytics/src/services/analytics-redis-retry.spec.ts
services/api-gateway/src/api/mobile/tenant-labels.spec.ts
services/api-gateway/src/auth/iam-authorization-revocation-subscriber.service.spec.ts
services/api-gateway/src/ws/ws-ticket-store.spec.ts
services/forensics/src/services/processor-config.service.spec.ts
```

Codex flagged these as "added without being committed" — they are still uncommitted and must be
`git add`ed with the rest, or the proof ships without the tests.

Temporary verification worktree `C:/veyviz-headcheck` created and removed; `git worktree list`
confirms it is gone.

**I did not commit. Authorisation to commit was not given.**
