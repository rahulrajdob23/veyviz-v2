# Current Task

Updated 2026-07-28 midday. Full deployment history in
`context/CURRENT_TASK.archive.md` (355 entries, not auto-loaded — see the memory map
in `CLAUDE.md`).

## READ FIRST

`docs/design/mobile-v2/AUDIT-2026-07-28.md` — the full 617-agent feature audit. 14
blockers, 65 major, 75 minor, plus the 92 findings its adversarial pass **refuted** and
why. Its screen inventory corrects three things this repo's own design docs get wrong:
the tab bar really is Home/Live/Alerts/Plates/More, Live really is a tree not a grid, and
**Alerts has no search field in the design** — earlier notes claiming it does were reading
Live's markup. It also establishes that **F7 Watchlist is only a greyed teaser row**, so
the "missing Watchlist screen" was never a defect.

The blocker list supersedes the priority order further down this file. Start there.

## The runaway workflow is finished

Workflow run `wf_3442b98e-493` ("veyviz-mobile-completion-audit") was launched with **613
agents, all on Opus**, because its verify stage was three sceptics per finding per area
with no cap and no explicit `model`. **Kill it from `/workflows`** if it is still running.
Its 12 area-audit results may be worth harvesting from
`.../subagents/workflows/wf_3442b98e-493/journal.jsonl` before deleting.

Relaunch rules for any replacement: `model: 'sonnet'` on **every** `agent()` call, one
verifier per finding not three, verify only `blocker`/`major` findings, and state the
agent cap up front. The project rule is already in `CLAUDE.md` — set `model` explicitly,
always.

## Where this stands in one paragraph

Veyviz Mobile V2 runs on the Galaxy F22 against live `app.veyviz.com`. **Live now works
for real** — the phone reads "5 of 5 online" with a real zone tree (Corridor, Entrance,
Gate Entrance, Reception) and real camera names, where it read "0 of 0 online / No cameras
yet" before. Home no longer invents camera faults and no longer hides the tenant's 78
alerts. The fingerprint flow is rewritten to cost one gesture instead of two, but **that
change is not yet verified on the device.** The remaining Live gap is the video itself:
preview tickets are granted (201) and tiles read "Connecting", so the missing piece is the
player, not permission or data.

## The four commits from this session

| Commit     | What it fixed                                                                                                                                                                                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `176a4244` | `liveProjection` read a flat row; the wire nests under `identity`/`location` and calls health `sourceStatus`.                                                                                                                                                         |
| `1b8aa3da` | **The real Live bug.** `canonicalId` found no top-level `id`, so `mapRows`' requireIds filter discarded all five cameras inside the transport. Also: `status: "unknown"` was being reported as a fault; and Home asked for alert `status=open`, which does not exist. |
| `eaf3ce79` | Home printed `crowd_threshold_exceeded` and `cam-03` to screen, and reported the 50-row page size as "50 things need your attention" against a true 78. Also carries the `.eslintrc.cjs` fix (its message does not mention it).                                       |
| `a6bb910b` | One fingerprint per unlock; a cancel no longer un-enrols; enrolment not re-offered when already on; the lock screen prompts on arrival.                                                                                                                               |

## Gates at `a6bb910b`

`pnpm run typecheck` 0 errors. `pnpm test` 609/609. `pnpm run test:render` 50 suites /
286 tests. `pnpm run lint` clean. **`tools/checkV2Tokens.mjs` and `checkV2Contrast.mjs`
printed nothing — not confirmed, re-run them.**

## Uncommitted

`services/mobile-experience/src/mobile-experience.service.ts` and its `.spec.ts` — the
plates scope fix, `resolveCameraScope(request, 'analytics.lnpr.read', true)`. It is now
**lintable** (that was the blocker), so it can be committed. Patch also saved at
`C:/Users/rahul/.claude/jobs/f2c047ac/tmp/mobile-experience-lpr-fix.patch`.

## Read the wire, never a fixture

Every mobile test fixture in this repo has been **proven** to encode shapes the server has
never sent. Eighteen green tests, six investigation agents and a synthesis pass all agreed
Live was a server fault; all were wrong. Capture first:

```bash
cd /e/vz && node rn-fetch.js install    # patches XMLHttpRequest over the Metro CDP socket
cd /e/vz && node rn-fetch.js dump       # endpoints + row counts, no identifier values
cd /e/vz && node sweep.js               # walks all five tabs, reads screen text back
cd /e/vz && node shape2.js              # status-field vocabularies only
cd /e/vz && node rn-reload.js           # reload JS without force-stopping the app
```

Captured truths (2026-07-28, tenant `kgf-studio`):

- `GET /live/cameras` → 5 rows, **nested**: `identity.{resourceId,cameraId,agentId,siteId,zoneId}`, `location.cameraName`, `sourceStatus:"online"`, `capabilities.live:true`. No top-level `id` or `status`.
- `GET /cameras?page=1&limit=50` → 5 rows, **flat**, and `status` is the literal string `"unknown"` for all five. The two endpoints disagree about the same cameras.
- Alert status vocabulary is `new | ack | closed` (`libs/shared/src/domain/alert.ts:48`). **There is no `open`.** Rollup: total 78, `new:77 ack:1`, `high:77 medium:1`.
- `POST /lpr/visits/search` → 201, `total: 0`, `completeness:"complete"`. Genuinely empty from the server while the web app shows plates — so the difference is in what mobile asks for.
- `POST /live/preview-tickets` → 201 twice. Tickets **are** granted.

## Confirmed open, in priority order

1. **Live video never renders.** Tickets granted, tiles say "Connecting". Compare against the v1 implementation in `apps/mobile/src/native/` and find what v2 lacks. `capabilities.live` is on the wire — check whether anything reads it.
2. **Verify `a6bb910b` on the device.** One prompt, opens by itself, cancel does not un-enrol.
3. **Plates empty from the server.** Trace the mobile LPR scope against what the web app sends.
4. **`kgf-studio` shown as the business name** on Home and More (sweep confirms 2 places; a third was previously reported). Rendering a tenant slug is rendering an internal identifier.
5. **"Time unknown"** on every attention card — find which field should carry the time and whether the server sends it.
6. **Icons half-migrated.** 8 files still import MaterialIcons; needs `react-native-svg` and a native rebuild.
7. **Watchlist screen absent.** The match score stays withheld — do not add it.
8. **Home missing sections** against `screenshots/01-batch1.png` / `03-batch1.png`: avatar badge + "All businesses" scope control, notification bell, full summary line, coloured left bar / icon tile / relative time / evidence footer on cards, and a person's name instead of the raw email.
9. **Alerts Filter screen (D4) never built.** Search + Filter row exists on the device.

## Working rules learned the hard way

- **Set `model` on every subagent.** A missing `model` inherits the session model; that is how 613 Opus agents got launched.
- **Cap fan-out before launching.** 3 verifiers × ~17 findings × 12 areas = ~600. Do the arithmetic first.
- Scope an agent to one screen, tell it to grep rather than read large files, and never make it loop on `typecheck`.
- **Every JS reload costs a sign-in** until `a6bb910b` is proven — batch device checks behind one unlock.
- Never claim a device result from a screenshot; read the text back with `uiautomator dump`.
- `MSYS2_ARG_CONV_EXCL='*'` is required for `adb shell` paths in Git Bash, or `/sdcard/x.xml` becomes `/Files/Git/sdcard/x.xml`.
- PowerShell here-strings (`@'...'@`) are a parse error in the Bash tool — use `git commit -F <file>`.
- **Never `git add -A`** here: 350MB of binary indexes get staged and the pre-commit hook wipes the tree.
- Commit in small batches; lint-staged OOM-kills eslint on large ones.
- An `eslint-disable` naming a rule this repo does not configure fails the lint gate.
- `npx expo install` breaks in this pnpm workspace. Use pnpm at the version in `node_modules/expo/bundledNativeModules.json`, always with `--virtual-store-dir E:/tmp/veyviz-mobile-brainstorm-pnpm-vstore`.

## How to run it

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render && pnpm run lint

# E:/vz is a short-path build workspace; the worktree path plus pnpm's virtual store
# produces CMake paths of ~390 chars against a Windows limit of 260.
# Copy individual changed files into E:/vz/src/... — do NOT rm -rf src while Metro watches.
cd E:/vz && EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 EXPO_PUBLIC_API_BASE_URL=https://app.veyviz.com \
  npx expo start --dev-client --port 8081
```

## Standing constraints

- The biometric/watchlist **match score is withheld end to end**. Never displayed, inferred, approximated, or given a field — not even null. The design brief §F7 asks for it; security governs.
- A number plate is personal data. Masking is the default.
- Never render an internal identifier or machine key: camera/agent/tenant ids and slugs, raw snake_case keys, WHEP/SDP/ICE/SMTP terms, upstream service names, raw exceptions.
- Tenant isolation is absolute. Server changes are **additive only** — the website reads the same responses.
- **Deploy nothing.** Production changes go through Cloud Build, Terraform and Helm only, and were not in scope this session.
- **Mobile store release: NO_GO.** Operator must supply: Play Console account + app entry for `ai.veyviz.mobile.v1`, an Android signing key (none exists), an Expo account and project (config expects one, nothing is linked), Apple Developer Program (iOS has never been compiled once), and FCM/APNs push credentials. Push stays safe-default no-send until those are approved, and must never claim a notification was delivered.
- Credentials were used on-device under explicit operator authorisation. **`kgf-studio-admin@veyviz.com` should be rotated**, and the `__Host-next-auth.session-token` pasted into the transcript should be invalidated.
