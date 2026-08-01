# Mobile v2 — handoff to the team that will own the source of truth

Written 2026-07-31, from `codex/mobile-brainstorm-v1`. Everything below was checked against
the repository, not recalled. Where something is unproven it says so.

---

## 1. Where the work is

|                                                       |                                                             |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| Remote                                                | `https://github.com/accumenbridge/veyviz-mobile-app-v1.git` |
| Branch                                                | `codex/mobile-brainstorm-v1`                                |
| Ahead of `codex/product-readiness-integration` by     | **191 commits**                                             |
| Of those, touching `apps/mobile`                      | **104**                                                     |
| Contains all of `codex/product-readiness-integration` | **yes** — it is a strict ancestor, nothing to catch up on   |

**The v2 mobile app exists on this branch and nowhere else.** Verified across every branch
and every worktree on the build machine: no commit outside this branch touches
`apps/mobile/src/redesign-v2`. It does not exist on the integration branch, and it does not
exist on the `codex/cft-*` line (see §4).

---

## 2. Do not cherry-pick commit by commit

A hundred and four commits over a base that has diverged since 20 July will conflict continuously
and you will spend longer resolving than reading. Worse, the sequence is not a clean story:
several commits were later corrected by others in the same range, and two commit messages in
the range **state things that are not true** and were corrected in the record rather than by
a rewrite (documented in `context/CURRENT_TASK.md`, section "CODEX REVIEW").

**Take the directory state, not the history.** The v2 app is self-contained by construction:

```
apps/mobile/src/redesign-v2/          168 files — the entire v2 app
apps/mobile/tests/render/v2/          63 files  — its render suite
```

Plus these, which v2 reaches into and which were changed for it:

```
apps/mobile/src/native/media/         WHEP session runtime + live grid playback pool
apps/mobile/src/services/veyvizPorts.ts        the API port layer v2 calls
apps/mobile/src/services/mobileWhepSessionRuntime.ts
apps/mobile/src/redesign-v2/RedesignV2App.tsx  the entry point
apps/mobile/App.tsx                            chooses v1 shell or v2 by env flag
```

`apps/mobile/src/native/` is the **v1 shell** and is a different app. v2 does not depend on
its screens. Do not merge the two.

The branch also carries **1430 changed files outside `apps/mobile`** — tools/quality gates,
services, tenant-isolation checks — from other tracks that happened to ride the same branch.
**That is not mobile work.** Filter to the paths above or you will import a great deal you did
not ask for.

Switch on with `EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2`.

---

## 3. Verify the port with the gate, not by eye

Run all five. They are fast and they are the only thing standing behind this work.

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
```

Last full run on this branch, executed by hand and read, not taken from a report:

- typecheck **0 errors**
- contract **694/694**
- render **569/569 across 80 suites**
- `checkV2Tokens.mjs` and `checkV2Contrast.mjs` both **exit 0**

One thing that will bite you if you port piecemeal: **the focused suites are not the gate.**
Twice in this work a change passed every test near it and broke a suite three directories
away — most recently because two independent changes both touched the fingerprint store and
a mock elsewhere still held the old shape. Run all five, every time.

Those two last scripts are design gates and they are strict on purpose:
`checkV2Tokens.mjs` scans **comments** too, so a hex colour in a comment fails the build, and
it requires any style object setting `fontSize` to set `fontFamily` in the same object.
Keep both scripts; they have caught real regressions.

---

## 4. Read this before you merge anything mobile — there is a second lineage

Nine branches — `codex/cft-a-hub`, `cft-b-hub`, `cft-web`, `cft-aux`, `cft-infra`,
`cft-d-efficiency`, `cft-e-defects`, `cft-f-mobile`, `codex/web-simplification-v1` — split
from this line at **`9cc566ca`, 20 July 2026**, and carry **70 commits touching `apps/mobile`
that this branch does not have.** They contain no v2 redesign at all; they are the v1 shell.

Among them:

```
fix(mobile): use H265-capable WebRTC runtime
fix(live): negotiate direct HEVC and fence shared transcodes
fix(mobile): recover fullscreen live after token refresh
fix(mobile): preserve live first-frame recovery window
fix(mobile): install adaptive decoder before React host
```

That is live-video codec work, on the exact problem this branch has been chasing — cameras
that are slow to start and only some of which come up. The tenant's cameras are H.265 and the
server transcodes only four at a time.

**It was deliberately not merged here**, because it is 218 commits from a divergent line
touching the same native files v2 had just repaired, and merging it on the eve of a device
test would risk both the green gate and the live-video fixes. It is a decision to take
deliberately with its own gate run.

If your repo descends from the `cft-*` line, you already have those 70 and you are taking v2
on top — which is the right way round. If it descends from
`codex/product-readiness-integration`, **you have neither**, and the codec work is a separate
thing you should go and get.

---

## 5. None of this has been seen running on a phone

Say this out loud to whoever receives it. The dev client on the test handset
(Galaxy F22, `RZ8RB02EZ6B`) is the **2026-07-28 07:47** build and predates every commit
described here.

- Live video **does** render — the owner has seen real frames. Any note claiming it has never
  shown a frame is wrong and was corrected.
- What is actually wrong with live video: slow to start, only some cameras come up, and a
  stream that starts can drop to "Reconnecting" after a few minutes. Root causes for the
  drop-out were found and fixed on this branch; **the fixes are unverified on hardware.**
- Do not report live video as working until a frame is seen on a device running your build.

A native rebuild is required, not a JS reload: `@react-native-async-storage/async-storage`,
`FLAG_SECURE` via `plugins/withAndroidSecurity.js`, and WebRTC are all native.

---

## 6. Four screens look broken because of the server, not the app

Do not open app-side defects for these. Each was traced to the server and the fixes are
**held by the product owner**, uncommitted or undeployed.

| What the owner sees                  | Actual cause                                                                                                                                                                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Insights says "Could not load"       | `GET /api/mobile/v1/analytics` returns **400** `unrecognized_keys` at the request envelope root. Traced to a strict RPC envelope on the mobile-experience side rejecting a key the gateway adds. Not proven; two candidate call paths remain. |
| Recordings says something went wrong | `GET /api/mobile/v1/recordings` returns **502** from the server.                                                                                                                                                                              |
| Number plates is empty               | Server-side tenant scope bug. **The fix exists and is uncommitted** in `services/mobile-experience/src/mobile-experience.service.ts` + its spec. Take it with you.                                                                            |
| No business name anywhere            | Server sends no display name, and the app correctly refuses to print the tenant slug instead.                                                                                                                                                 |

The app's own error copy for these is deliberate and correct — Recordings says _"Something went
wrong on our side. This is not an empty result."_ Do not replace honest failure states with
cheerful empty ones.

---

## 7. Rules that must survive the port

These are product and security constraints, not style preferences. They are enforced in tests
and several were fixed more than once after being quietly broken.

- **Never print an internal identifier**, tenant slug, HTTP status, error code or raw enum key
  on screen. A missing business name is better than a slug shown.
- **Never claim a number the app does not know.** A figure that could not be worked out is
  withheld and said to be withheld — never guessed, never shown as zero. Silence reads as zero,
  which is the reassuring answer and therefore the dangerous one.
- **Number plates are personal data.** Masked to the last two characters by default. Do not
  widen this, including in search boxes, accessibility labels or fixtures.
- **Match score is withheld end to end** and must never be displayed or inferred.
- **Push must never claim delivery.** Registration exists but sending is not switched on, and
  the app says so.
- **Human auth and machine auth are separate systems.** Keycloak sessions at `hub.veyviz.com`;
  mTLS device certificates at `hubingest.veyviz.com`. Never let one stand in for the other.
  (Renamed 2026-07-31 from `app.veyviz.com` / `ingest.veyviz.com`; this line was stale until
  2026-08-01.)
- **Tenant isolation is absolute.** One defect on this branch would have shown one business's
  alerts under another business's name after a workspace switch; it was caught in review, and
  the guard now lives inside the shared loader so no future screen can forget it.

---

## 8. What you are inheriting open

Full detail in `context/CURRENT_TASK.md` and
`docs/design/mobile-v2/review-2026-07-31/triage/state.json`.

- **Fingerprint is a session-resume mechanism, not a credential alternative.** The sign-in
  screen still cannot be answered with a fingerprint. This is a redesign, not a bug.
- **30 majors triaged but not worked**, in `docs/design/mobile-v2/review-2026-07-29/triage/*.json`.
  Each carries rootCause with file:line, owner impact in plain words, files, fix and tests.
- **Live tab, needs device evidence before code:** a stream slot freed by a failed start is not
  handed to the camera waiting for it. Closing this means a feedback loop that can oscillate —
  do not attempt it from reading alone.
- Store release is **NO GO** until an operator supplies Play Console entry
  (`ai.veyviz.mobile.v1`), Android signing key, Expo account/project, Apple Developer Program,
  and FCM/APNs.

Two audit corpora are worth keeping — they are large, adversarially verified, and expensive to
reproduce: `docs/design/mobile-v2/AUDIT-2026-07-28.md` (617-agent feature audit, 92 findings
recorded as refuted with reasons) and `docs/design/mobile-v2/ux-audit/` (305 findings, 57
refuted). A finding recorded as refuted should not be re-raised without new evidence.

---

## 9. Credential hygiene

`kgf-studio-admin@veyviz.com` should be rotated — a session token for it was pasted into an
old transcript. Treat that token as invalid.
