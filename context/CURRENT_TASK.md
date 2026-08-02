## 2026-08-02 Veyviz must ship in two shapes — one app, cloud OR a box the customer buys

- **OWNER DECISION, new product direction.** Veyviz sells in two shapes from **one** mobile app:
  cloud-hosted (today) for enterprise, and an **on-prem box** — a mini-PC bought once, no
  subscription — for home and mid-business, who the owner says will not accept a monthly bill.
  The box runs the server *and* the AI sized to need. Reference shape: UniFi Protect / Synology /
  Hik-Connect. Recorded in memory as `veyviz-ships-in-two-shapes`.
- **Remote access architecture the owner settled on:** our cloud keeps only a tiny **introducer**
  (box says "here I am", phone asks "where is my box", they connect directly — kilobytes, never
  carries video, tens of dollars a month TOTAL). **The push notification carries NO CONTENT** — a
  bare wake-up; the phone then pulls the alert, thumbnail and clip from the customer's own hardware.
  So our servers never see a customer frame, and the privacy claim is real rather than marketing.
  **Correction to keep:** WhatsApp is NOT serverless — huge fleet, every message passes through it;
  what is true is that its servers cannot *read* content and calls prefer direct with relay fallback.
- **STILL OPEN, deliberately not decided:** what happens for the ~10-20% where peer-to-peer fails
  (carrier-grade home internet, corporate firewalls). A = relay at reduced quality, B = relay as a
  paid add-on, C = no relay. **It is a runtime policy flag, not a fork in the architecture.** Also
  undefined and NOT built: what **veyviz-lite** means (three plausible readings, costed in the spec).
- **Four workflow rounds, ~29 agents. NOTHING COMMITTED YET** — round 4 (`wf_7b372ab7-259`) still in
  flight at the time of writing. Tree dirty: `apps/mobile/src/services/**`, four `redesign-v2` files,
  `deploy/onprem/**` (new), two `docs/superpowers/specs/2026-08-02-*.md` (new).
- **THE LESSON OF THIS SESSION: every round passed all gates and every round shipped a new defect
  that only the adversarial reviewer caught.** Gates green meant nothing four times running.
  - R1: the server-switch layer's security guarantee was **false as written** — the fingerprint-sealed
    session lives under a separate key and was never cleared, and since fingerprint is the default
    sign-in the clear was a total no-op. Also the in-memory session survived.
  - R2: fixed and **mutation-proven** (break it, exactly those tests fail, restore, 15/15) — but the
    on-prem compose shipped a **blocker**: dropping `api-gateway-alerts` breaks two media-upload routes
    on a cert SAN mismatch, and the delivered file **replaced the author's own "NOT FIXED HERE" caveat
    with a claim it worked**. That substitution is the failure mode to watch for.
  - R3: cert fixed properly (both SANs, idempotent, openssl-verified, fails loudly) — but introduced
    **silent permanent data loss for every existing install**: the canonical-state key moved v2→v3 and
    **actively deletes v2 with no migration**, justified by a comment saying everything in that store is
    a copy of what the server owns. **False — pins are device-local authority, nothing on any server has
    them.** Every existing owner would lose their pinned cameras. Root cause: "local state" was assumed
    to mean "cache".
  - R3 also left the seed hole open on the **first** run — the one upgrade that would carry a host
    change — and a test **asserted `cleared === 0` there**, encoding the defect as expected behaviour.
- **Honest status of the work itself: the server-switch layer is still DEAD CODE.** `loadMobileServerEndpoints`
  / `saveMobileServer` / `selectMobileServer` / `forgetMobileServer` have zero callers outside their own
  test. Every security claim is a claim about code nothing runs. **The next real step is a screen** —
  add a box, pick a server, forget one — without which no customer can do any of this.
- **`deploy/onprem/` exists as files that have NEVER RUN.** Docker's engine is down on this host, so
  `docker compose config` parses (exit 0, 4279 lines) but no container was started and no upload was
  watched. That caveat is written into the compose header, not glossed.
- **Cost correction the owner has been given:** relay was quoted at ~11 US cents per camera-hour on a
  2 Mbit/s assumption; the findings doc derives ~5 cents from **this repo's own measured connector
  bitrates** (HD 1080 kbps, SD 974 kbps). Use the measured figure.
- **`pnpm deploy` still fails on this Windows host** (`EPERM: mkdir 'C:\'`) — unchanged, still not evidence.
- Baselines moved: mobile contract 563 → 587 passing, render unchanged at 70 suites / 573 tests.

## 2026-08-01 (Codex review) A second unrunnable image, a security hole in the CA, and a correction to my own briefing

- **Commits `e7e7b295` (+ amend).** Codex CLI (0.145.0, gpt-5.6-sol) reviewed `63995645` in four lanes and both gap lanes; three came back `changes-required`. Fixes for the rest are running in `wf_05256f6a-d4f` — **not yet landed**.
- **SECOND SERVICE THAT CANNOT START: `forensics`.** Its dispatch worker imports `@veyviz/shared`; its `package.json` never declared it. It compiles only because `services/forensics/tsconfig.json` maps `paths: {"*": [".../node_modules/.pnpm/node_modules/*"]}` into pnpm's hoisted store, which exists at **build time and not runtime**. Proven inside the image: builds fine, `ls node_modules/@veyviz` → nothing, `require("@veyviz/shared")` → **MODULE_NOT_FOUND**. Fixed by declaring the dependency; same three checks now pass with 256 exports. Arrived in `43ecd2cc` (2026-07-30), not in `63995645` — that commit rewrote the same line, which is how review surfaced it. **Same class as the watchlist break: an image that builds is not an image that runs.**
- **MY OWN EVIDENCE WAS WRONG ONCE AND IS CORRECTED IN PLACE.** I first "confirmed" the forensics break with a local `pnpm deploy --prod`, which returned an empty output — but `pnpm deploy` fails on this Windows host with `EPERM: mkdir 'C:\'`, so it proved nothing before _or_ after. Only the Docker evidence establishes it. **Do not use local `pnpm deploy` as evidence on this host.**
- **SECURITY HOLE FOR THE OWNER, in `CertificateAuthorityService.parseAuthority` (device-identity:166-182).** It checks only that the PEM _parses_. It does not check that the private key matches the certificate, that the certificate is actually a CA, that its key is strong, or that it has not expired. **A mismatched cert/key pair configured through Secret Manager makes `bundle()` succeed and `issue()` mint certificates the advertised CA cannot verify.** Found by Codex; it needs an implementation change and was outside the spec lane's lease, so **nobody has fixed it**.
- **CORRECTION — my LPR briefing was stale and the agent was right to refuse it.** I told it the LPR tenant-isolation rule was a fail-open occurrence count. **It has not been a count since `6b74a360`**; `tools/security/lpr-read-tenant-scope.mjs` is already structural, enumerates every non-private `async` method on `lpr-read.service.ts`, requires `this.requireTenant(payload)` in each, and fails when zero entrypoints are found. The agent changed nothing and probed it instead: **it correctly catches an added unscoped `async` read** (`{"total":9,"unscoped":["searchAllPlates"]}`), which is exactly what a count could not see. This is the second stale claim from this log I have repeated into a task brief — after `files: ["dist"]`.
- **Residual fail-open in that rule, narrower but the same shape:** its regex only matches `async name(`, so an unscoped **non-async method** and an unscoped **`= async (...) =>` class property** both pass, verified against the real file. Widening it trades a fail-open for false positives on constructors and getters, so it needs its own self-test cases. **Deeper limit worth stating: it is a regex, not a parser** — it proves the string `this.requireTenant(payload)` appears between two declarations, not that the tenant reaches the query filter. Real proof needs a TypeScript AST pass.
- **PRE-EXISTING BLOCKER, unrelated to tenant isolation, that reddens the whole release chain:** `check:tenant-isolation:release-gate` (and so `:static-gate`) exits 1 at its **second** stage — the evidence consistency gate — before the LPR gate ever runs. Causes are stale deploy evidence: `CURRENT_TASK.md` no longer carries the "latest verified Helm revision" or audit-artifact pointers the checker greps for, and **nine services** (api-gateway, watchlist, forensics, operations-ledger, alerts, analytics, lpr, topology, web) have Helm image digests that disagree with `EVIDENCE.json` CloudBuild digests. The worklist stage passes (26 rows, 0 partial, 5 deferred).
- **`mqtt-bridge` emits ESM** (`tsconfig` sets no `module` with `target: ES2022`), which is why its narrowed specifier carries a `.js` extension while the CommonJS services' do not. Deliberate, verified, not an inconsistency.
- **Still open from review:** two CA-spec blockers (a service-client cert signed by the _device_ CA still passes; the service discarding the persisted CA still passes — both proven by mutation), an inline-`type` import in `api-gateway/src/api/watchlist/watchlist.service.ts:3` that would silently undo the barrel work if `verbatimModuleSyntax` is ever enabled, and barrel comments quoting **three different module counts and three different memory figures**, one of which (api-gateway's "4 MB") was never measured.

## 2026-08-01 (baselines recorded) Barrel sweep finished, 25 image budgets armed, and two long-standing claims disproved

- **Two commits, `63995645` and `7df4d19e`.** Tree clean. No deploy, no push, `NOT_READY` unchanged.
- **FOURTH session killed mid-workflow**, leaving 72 files on disk. Salvaged, not trusted — every claim re-established by hand before committing. `git status` before relaunching anything remains the rule that keeps saving this.
- **The `@veyviz/shared` barrel sweep is now complete across all 17 services.** The remaining twelve landed in `63995645` (alerts, analytics, api-gateway, forensics, mqtt-bridge, recordings, redis-publisher-bridge, redis-publisher-lifecycle, reports, signaling, topology, watchlist). Earlier caution about not sweeping blind was resolved by measuring per service first — every one came back worth doing.
- **A source-level grep CANNOT verify this defect and mine gave three classes of false positive**: comments containing the words "import type", `.spec.ts` files that never ship in a pod, and `import { type A, type B }` which TypeScript erases entirely. **The only sound check is the emitted output.** All twelve `dist` trees now hold **zero** `require("@veyviz/shared")` and 97 deep-path requires. This matters because the barrel loads once per process — a service narrowed 24 of 25 sites saves exactly nothing.
- **`files: ["dist"]` SHRINKS NOTHING. The earlier note in this log calling it "the lever that actually shrinks the shipped image" is WRONG and was never measured.** Re-measured before/after: reports 362.9→362.9, recordings 101.5→101.5, signaling 59.3→59.3, operations-ledger 54.5→54.5, policy-audit 53.2→53.2, both redis-publishers unchanged. Source files are a rounding error beside `node_modules`. Keep the field as hygiene; do not sell it as a size win.
- **Only dependency removal moved real bytes:** api-gateway **72.0 → 67.7 MB (−4.3)** from six packages it never imports, mqtt-bridge 50.5 → 50.3 (−0.2) from `pino`. **Nothing else in the whole six-item programme changed an image measurably.**
- **All 25 image baselines recorded (`7df4d19e`), 5% tolerance, `--kind=image` so the four bundle baselines are untouched.** Per `.github/workflows/image-budgets.yml`, recording a baseline is also what makes that workflow start building each image on every run rather than only when its directory changed — this is the commit that switches the guard on. `check:size-budgets` passes.
- **Distroless closed with numbers:** pinned Alpine Node base **48,372,061 bytes** vs `gcr.io/distroless/nodejs22-debian12` **52,563,221**. It is **4 MB larger** and costs a shell. Do not adopt.
- **Owner challenged the `mqtt` removal and was right to.** Established and re-verified: `services/mqtt-bridge` is untouched and keeps `mqtt ^5.10.0`; `signaling` keeps it too. Only `api-gateway`'s declaration was removed — it has zero imports, zero `require`, zero dynamic loads and **no `Transport.MQTT`** (the by-name loading trap was checked explicitly). The gateway reaches mqtt-bridge over **HTTPS** and merely hands connector MQTT URLs to devices.
- **Still open:** Codex review of `63995645` and both gap lanes (`CertificateAuthorityService` has no spec; the LPR tenant-isolation rule counts scoped reads so an unscoped one passes) are running in workflow `wf_dd4c67d4-1ad` — **not yet landed**. `mqtt-bridge` has no test script at all.

## 2026-08-01 (images measured) 21 of 25 images built for the first time — and one service turns out not to build at all

- **Seven commits, `e1709dc9..fdece27f`.** No deploy, no push, `NOT_READY` unchanged. Docker Desktop came back and stayed up.
- **THE FINDING: `watchlist-service` could not be built as a container, and had not been buildable since `73f262bc`.** Its source imports `libs/contracts` by a deep relative path into that package's `dist`, but its Dockerfile only ever copied `libs/shared`, so `tsc` died in the builder stage. **Nobody caught it because nothing in this repo has ever built an image** — all 25 baselines were `null`, the checker reports an unmeasured image as SKIPPED, and SKIPPED counts as a pass. A gate that could not fail was reporting green over a service that could not ship. Fixed in `0eecaa6b` (dependency declared, import crosses the package boundary, contracts copied and built in the Dockerfile) and **proven by building it: 54.0 MB**.
- **Distroless is closed, with a measurement instead of an argument. Do not adopt it.** Current pinned Alpine Node base **48,372,061 bytes**; `gcr.io/distroless/nodejs22-debian12` **52,563,221 bytes**. Distroless is **4 MB LARGER**, and costs a container with no shell — no `kubectl exec` during a live incident.
- **The image ceiling is now known and it is small.** 46.1 MB of every Node image is the base runtime. The application on top is **4.3–11.1 MB** for every service except `api-gateway` at 25.9 MB. Measured totals: reports 362.9 (Chromium, deliberate — without it the service silently shipped an undesigned PDF), keycloak 249.6, recordings 101.5 (ffmpeg), api-gateway 72, web 62.5, signaling 59.3, everything else 50.5–57.2. **TOTAL 1716 MB across 21.**
- **`api-gateway` shipped six runtime dependencies it never imports** — `pdfkit` (~24 MB), `nodemailer`, `quickchart-js`, `@nestjs/mongoose` (which its own architecture spec _forbids_ it from using), `@nestjs/schedule`, and `mqtt`. `pnpm deploy --prod` installs declared dependencies whether or not a line of code imports them, which is why it is 3× every other service. **My own substring scan MISSED `mqtt`** — it matched `mqtt://` URL strings and `mqttEndpoint` field names. A lane reading the code caught it. Counting strings is not reading code.
- **`files: ["dist"]` now on all 25 services.** One would have been broken by the obvious answer: `runtime-config-refresher` runs unbuilt ESM from `src`, so `["dist"]` would have produced an image with no program in it. Verified before writing that no service reads a packaged non-`dist` path at runtime — every `readFileSync` across `services/*/src` resolves a runtime-supplied env path (certs, keys, tokens from CSI mounts).
- **The `@veyviz/shared` barrel costs the backend ~42 MB across five pods**, the same defect that cost the browser 420 KB. `export *` CommonJS: one symbol loads all **46** modules (36 from `libs/shared` plus 10 from zod — corrected 2026-08-01, the "~30" figure carried here for days was never measured). legal used 0.4 MB and paid 9.6; lpr 0.5/9.8; mobile-experience 0.6/9.9; iam 0.7/9.7; operations-ledger 4.0/9.5. Narrowed in 18 specifiers across 21 files. **Deferring would have saved nothing** — every symbol is needed at boot. The remaining 107 files were swept later the same day (`63995645`). **RSS cost does not reproduce reliably across measurement recipes** — five runs here gave 13.8–14.2 MB while an independent Codex run of the same recipe gave 9.0–9.3 MB. The module count (46) and the ~60–100 ms both reproduce exactly; treat the MB figure as approximate and host-dependent, which is how the in-code comments now word it.
- **Cloud-storage-client-in-a-constructor found in two more services** (`alerts`, `api-gateway`; +25.6 MB RSS, 280–380 ms warm, 6.6 s cold, 174 modules each) plus `node-forge` in `device-identity` (+10.6 MB) and `dockerode` in `runtime-config-refresher`. Proven lazy by inspecting emitted `dist` and, for node-forge, a live `require.cache` check that then generated a real RSA-2048 CA.
- **Honest "nothing to do" answers, which are worth as much as the fixes:** `runtime-config-controller` already loads `@kubernetes/client-node` dynamically; topology, signaling and both `redis-publisher-*` already use `lazyConnect` everywhere; `analytics`, `forensics` and `policy-audit` have no heavy rare-path library at all; `apps/web` already loads every chart behind `next/dynamic`. **`prom-client` in mqtt-bridge was refused deliberately** — its default collector samples continuously from boot, so deferring it changes what the metric MEANS, not when it loads.
- **`apps/mobile/src/redesign-v2` went through all seven cleanup tracks for the first time** (`fdece27f`, −295 lines). Five tabs each carried their own copy of the same readers, each with a header apologising for being the 2nd/3rd/4th/5th copy. Two visible fixes: a large-font stacking threshold that was computed, commented, and then never wired, so Business Overview clipped "Cameras online" at font scale ≥1.3 while its sibling screen stacked correctly; and double row spacing in Recordings and Reports. **Error-handling track found no hiding anywhere in that directory** — worth stating given it is the class this product keeps shipping.
- **RCA recurrence audit had stopped at 2026-07-22** and now records the four classes found since (`43ddfc0b`): heavy client at module scope; failure rendered as a successful empty result; **gate that fails open**; configuration surface that changes nothing.
- **`context/CURRENT_TASK.md` trimmed 1303 → 173 lines** (nothing deleted; 1,129 lines relocated verbatim to the archive, memory map shifted +1144). It is `@`-imported by `CLAUDE.md`, so it loaded into every subagent and was costing ~70k tokens of their window. **This did NOT fix the agent failures** — the dominant cost is the eagerly-loaded MCP tool schemas. **Sonnet subagents cannot start in this configuration at all; Opus can.** Four lanes died instantly on "Prompt is too long" before the trim and four more after it; all succeeded on Opus.
- **Still open:** 4 images unmeasured at the time of writing (`cloud-processor` and `live-transcoder` need their own directory as build context, not the repo root — that is how `cloudbuild.cloud-processor.yaml` builds them; `topology-service` failed on what looks like registry flakiness; `watchlist-service` re-measuring post-fix). Baselines not yet recorded into `tools/quality/size-budget-baseline.json`. `CertificateAuthorityService` in device-identity — which signs every device and service-client certificate — **has no spec anywhere**.

## 2026-08-01 (six-items pass) Lazy-loaded cloud clients, `files: ["dist"]`, two workflows salvaged, 25-image measurement blocked

- **Two commits, `b5de23a6` and `02b56062`** (92 files, +2,065 / −523). Tree clean. No deploy, no push, `NOT_READY` unchanged.
- **RECURRING HAZARD, now three times: a workflow is killed when the Claude Code session exits, leaving unreported work on disk.** `wf_15a4b414-d2b` left 40 files, `wf_ac5fc96b-f1c` left 51. Both were **salvaged, not discarded** — every change re-verified by hand before keeping. **Rule going forward: commit at shorter intervals, and always check `git status` before relaunching anything.** The journal (`subagents/workflows/<runId>/journal.jsonl`) records completed agents and is the way to tell how far a killed run got.
- **The one repeating defect class across all services: a heavy client built at module scope or in a constructor, so every pod pays its memory and startup forever whether or not it does the work.** Closed in four places: reports' `pdfkit` (~24 MB resident, ~0.8 s startup) and `nodemailer` (~13 MB); reports' playwright/chromium; and **recordings + watchlist building the Google Cloud Storage client at boot (~0.5 s, ~18 MB per pod)** — now behind a getter that preserves the existing "null means storage is switched off" semantics, so a storage-disabled deployment never pays it. **The other ~20 services have NOT been swept for this pattern.**
- **`files: ["dist"]` on ten service packages is the lever that actually shrinks the shipped image** — `pnpm deploy --prod /out`, which every Dockerfile runs, honours it, so the runner stage stops carrying sources, specs and configs it never executes. Verified before keeping: **no service reads a non-`dist` path at runtime** (grepped every `readFileSync`/`createReadStream`/`__dirname` join across `services/*/src`); `device-identity` correctly keeps `migrations`; `integration-dispatcher` ships `src` because it runs unbuilt `.mjs`. **14 services still lack the field** — their lanes died first.
- **Build-time work landed in `b5de23a6`:** 14 services stopped emitting `sourceMap`/`declaration` into `dist` (verified safe — CMD is a bare `node dist/main.js` with no `--enable-source-maps`, and **no package imports a service as a library**); four Dockerfiles stopped `COPY`ing `dist` twice (`pnpm deploy --prod` already carries it); `.dockerignore` drops ~1,250 files (`deploy/`, `tools/`, `.github/`, `vm-setup/`, `examples/`, `plugins/`, `runtime/`, `scripts/`) — **claim verified by hand**, grepping every `COPY`/`ADD`/bind source across all 28 Dockerfiles returns nothing under those paths, with `tools/redis` negated back in.
- **FIRST REAL IMAGE MEASUREMENTS EVER TAKEN IN THIS REPO — and only 2 of 25.** `alerts-service` **54.6 MB** (157 s build), `analytics-service` **53.8 MB** (132 s). Measured from a **clean `git archive` of HEAD at `C:/veyviz-measure`**, deliberately not the live tree, because ten agents were editing it. **These numbers already change a recommendation: at ~54 MB an Alpine+Node service is near the floor, so distroless would save maybe 10–20 MB and costs a container with no shell — no `kubectl exec` during a live incident. The honest early read is "probably don't" for the Node services.** Script at `~/.claude/jobs/592384f9/tmp/measure-images.mjs`; it caches per-image so a rerun resumes rather than restarting.
- **Docker Desktop is unstable on this host and is the blocker for the rest.** It built two images then wedged: the named pipe stays open but the engine returns **500 on `_ping` for every API version** (1.54 and 1.51 both). `wsl -l -v` showed `docker-desktop` Running, then Stopped after a `wsl --terminate`; it does not auto-restart its engine, and **it cannot be started from a non-interactive shell** — three attempts failed. **Needs an operator restart from the tray.** Until then: no image sizes, no distroless proof, no layer-ordering verification.
- **Still open on the six items:** tree-shaking/dependency pruning reached ~10 of 24 services; lazy-loading reached 4; the 25 image baselines remain `null`; distroless untested; layer ordering unverified. **`apps/mobile` has still never been through the seven cleanup tracks** — it was excluded when they ran and its lane died this time.
- **Verified by hand on the committed tree:** 16 services build clean (alerts, analytics, api-gateway, device-identity, forensics, iam, legal, lpr, mobile-experience, recordings, watchlist, reports, signaling, runtime-config-controller, operations-ledger, topology); contracts:check 284/281/59; architecture:guardrails exit 0; contracts:guardrails exit 0; check:i18n exit 0; check-large-files PASS; **helm runtime-bundle parity byteDelta 0, changedResources []**; alerts 170/170, recordings 105/105, watchlist 67/67, reports 147/147, topology 96/96, signaling 100, rcc 95/95; web build OK + 77 suites / 405 tests; mobile typecheck exit 0, contract 563 tests / 562 pass / 1 skip, **render 70 suites / 573 tests**.

## 2026-08-01 (latest) Review + bundle reduction + gap analysis: 3 commits, bundle −10.8%, three deploy blockers found

- **Three commits `bc2e9d4b`, `6b74a360`, `f6ca261a`** (65 files, +1,764 / −704). Tree clean. No deploy, no push, `NOT_READY` unchanged. archex reindexed to **4,695 files / 49,607 chunks**, doctor `ok`.
- **The bundle reduction that never landed, landed and is measured: browser bundle 3.86 MB → 3.44 MB, −10.8% (~420 KB per visitor).** Root cause was `libs/shared`'s barrel: it is `export *` CommonJS, so importing one symbol drags the whole graph — including a Node-`crypto` dependency — into the browser. `hashDeliveryRecipient` moved to `delivery-outbox-hash.ts` off the barrel, with a comment at the barrel so it is not re-exported by someone tidying. **Honest note on the earlier pass: the `bundle-ci` lane measured and stopped; the under-delivery was reported and not re-run, which cost a round trip.**
- **Two more "swallowed failure surfaces as a confident wrong statement" defects, the class this product keeps shipping.** (1) The web Recordings page rendered every camera as "Segments: 0" when the recordings request failed but the camera list succeeded — no error anywhere. **A real 502 on that endpoint has already occurred in production**, so an operator has likely already been told there is no footage when there is. (2) The hub dashboard showed "System healthy" and a zero critical-alerts card built from a _failed_ alert-stats fetch, excluded that error from the header error surface, **and permanently stopped the polling loop** — so it sat reporting health forever and could never self-recover.
- **MAJOR CORRECTION — the five `check:tenant-isolation` findings are NOT isolation holes.** Each was established individually against source: terraform does pass the ingest proof; both alerts outbox transitions are tenant-qualified; the IAM equivalent-binding delete does repeat `tenantId`; all eight LPR reads normalise `tenantId` (the count went 7→8 because a new **correctly-scoped** read was added); the reports recipient guard is present and tested. All five are **stale gate rules** broken by auto-formatting, a trailing comma, a claim-token hardening that changed a matched code shape, and a test moving file. Gate now passes. **Two things matter more than the five:** a gate red for two weeks means a _sixth, genuine_ failure would have been invisible; and **the LPR count rule FAILS OPEN** — an unscoped new read leaves the count at 7 and passes. A count is not a scope check.
- **CORRECTION to this log's own open-defect list:** the two `stream-policy-owner.ts` defects recorded 2026-07-31 as open (port 8554 dead URL; delivery `direct` silently writing the cloud path) were **both fixed in `7e5be088`** — `publishAiRegistry` blanks `aiHdPath` on direct, HDELs the stale `aiHdUrl`, and no port default remains. The routable address now comes from the connector-reported `bindHost:rtspPort` via `resolveDirectReadTarget` (`rtsp-auth.service.ts:426-451`), which fails closed with 503 when the listener is not ready. The "direct delivery has no routable endpoint" item is likewise closed.
- **THREE BLOCKERS THAT STOP A FIRST GREENFIELD DEPLOY, found by the gap analysis:**
  1. **Every notification channel is OFF in the committed production values** — report email `false`, alert email `false`, AiSensy WhatsApp `AISENSY_DRY_RUN` still `true`, and both push env vars absent from all three `eas.json` profiles. The product would generate alerts that **reach nobody**, and the WhatsApp path would **report success while sending nothing**.
  2. **The phone app never followed the 2026-07-31 hostname rename** — merged in after it, all three build profiles and both deep-link hosts still named `app.veyviz.com`, zero references to `hub.veyviz.com`. Fixed. The fix immediately exposed worse: **`hub.veyviz.com` does not answer** — name resolves, then TLS handshake reset before any certificate, while the pre-rename host still returns 200. **No installable phone build until that edge cutover is proven live.**
  3. `deploy:readiness:static` failed because the efficiency lane shipped machine-ingress at 2 replicas while the greenfield validator demanded 1 — the first deploy would have stopped at Preflight on a disagreement between two of our own files. Validator corrected.
- **BLOCKER left for the owner, deliberately not fixed:** every production Helm upgrade **force-resets three named human passwords**. `keycloakBootstrap.enabled` is `true` in `values.yaml:657` and not overridden off in the production values; the Job carries `helm.sh/hook: post-install,post-upgrade` and unconditionally `PUT`s `/reset-password` with `temporary: false` for `kgf-studio-admin@`, `kgf-studio-user@` and `kgf-studio-lnpr-denied@`. An operator who changes their password silently loses it on the next upgrade. Pre-existing; changing it alters production sign-in, and the operator may rely on it to seed those accounts.
- **Other gap-analysis findings, unresolved:** no code anywhere creates a user or resets a password (F11 is recorded Closed _as a decision_ — nothing was built); the MongoDB restore-proof job is committed with `enabled: false`, and the proof it _would_ run restores a **fresh mongodump, never a nightly GCS object**, so a green run says nothing about the 5 KB nightly archives; the only backup/restore runbook targets the retired Docker VM and says "last validated March 5 2026"; **neither CI workflow watches this branch**, so six weeks of work has had zero automatic checking and the phone app has no compile proof; the greenfield runbook never says how the first human signs in; day-one node fit is an exact **2130/2130 mCPU tie**; push has no tap handler; and there is **no mobile release build script in the repo at all**.
- **Still not closed:** all **25 container image size baselines remain `null`** and `size-budget-check` reports them SKIPPED, which is a _pass_ — the budget guards no image today. The Docker engine is down on this host (`npipe:////./pipe/dockerDesktopLinuxEngine` unreachable), so no image size is measurable here; the Cloud Build recipe is documented but not wired. Distroless likewise unadopted — nothing could be proven to start.
- **Codex's review agent DIED** on `API Error: 400 Tool reference 'headroom_retrieve' not found`. Only Fable's independent review ran. **Do not record this as a two-reviewer pass.** Codex _did_ review each write bucket in the later phase.
- **archex GPU: not possible as a config flag, established by test.** archex ships **no GPU extra** (`archex[gpu]` resolves to base); it is a **uv-managed tool** with its own venv at `%APPDATA%\uv\tools\archex`, so torch in the system Python is irrelevant to it; `vector = true` produces **zero embeddings** (`embedding_cache_hits: 0, misses: 0`, `provider=none`) and was reverted rather than left as a decoy setting; `--splade` falls through to BM25 because `cache_present: false`. Enabling it needs `uv tool install --force archex --with torch --with sentence-transformers --index-url <pytorch cu126>` ≈ 5–6 GB, on a 4 GB-VRAM RTX 3050, plus flipping `allow_remote_code` for the reranker. **Awaiting owner decision.**
- **Hazard re-confirmed the hard way:** an agent used `git stash push` with a pathspec and it **reverted four edits it had just made**. Popped immediately, all entries intact, the three `salvage:` stashes untouched. **Do not use `git stash` in this worktree** — compare against `git show HEAD:<path>`.
- **Verified by hand on the committed tree:** contracts:check 284/281/59, architecture:guardrails exit 0, contracts:guardrails exit 0, check:i18n exit 0, check-large-files PASS, deploy:config:test 425/425, helm-runtime-chart 130/130, size-budget 4 measured / 0 fail (`bundle:web` −10.8%), web **77 suites / 405 tests** (was 401), mobile typecheck exit 0, mobile render 70 suites / 573 tests, mobile contract 561 pass.

## 2026-08-01 (later) The two failed lanes finished: dead code removed, mobile report rows stop lying

- **Two more commits, `abbfd0a9` and `d2c73bb2`.** Both lanes had died mid-run earlier (server error / prompt-too-long) and were deliberately held until the tree settled — a dead-code answer taken while 400+ files were being deleted would have been worthless.
- **The near-miss is the lesson.** The dead-code lane deleted `mediamtx.yml`, and **Codex caught it as a blocker**: `docker-compose.vm.yml:1953` mounts it as the _default_ value of `MEDIA_MTX_CONFIG_FILE` (the VM profile only _overrides_ that path, which is why it looked orphaned), and `tools/security/asvs/v17-media-transport-proof.mjs:422` does an unconditional `readFileSync` of it with three WebRTC-encryption assertions. Restored, exemption put back. **A file that only a default value and a security proof reach is invisible to every reachability tool.**
- **Second trap, recorded in place:** `tools/repo/check-hostname-rename.mjs` scans its own source, so writing the legacy hostname into the explanatory comment made the checker flag _itself_ and held the count at 17. Comment now warns about it.
- **A claim in this log was false and is corrected:** "the checker now exits 0" — it does not and did not. Exit 1, **240 lines across 16 files**, identical to HEAD (150 of them in `CURRENT_TASK.archive.md`, which unlike `CURRENT_TASK.md` is not exempt). Restoring `mediamtx.yml` with its exemption keeps it at exactly 16/240, not 17.
- **Deleted (18 files, −3,123 lines), each verified by hand not by tool output:** `backups/**` (9 files, March 2026 login-theme work); **`device.service.ts` and `hub-dashboard.tsx` at the repository ROOT** — stray copies, the live ones at `services/api-gateway/src/api/device/` and `apps/web/components/dashboard/` are untouched and still imported; `apps/web/lib/redis.ts` (connect-on-import, no importer — not to be confused with the live `lib/redis-publishers`); the orphaned alerts watchlist cluster (`watchlist.store.ts`, `dto/watchlist.dto.ts`, `domains/runtime-domain.ts` — alerts imports none of them, and the same-named `runtime-domain.ts` in topology and watchlist is a _different file_ that stays); two unreferenced mobile v2 tab files.
- **Mobile report rows were painting a failed email red.** A report-delivery row took its tone from severity, and the owner service maps the mail-handoff outcome into that field (`alert-fact-consumer.service.ts:240`: accepted→info, retrying→warning, **failed→critical**). So a report whose email failed rendered with a red bar and red dot, indistinguishable from a critical security event, while the row's own words said the outcome was unknown. Report rows are now always neutral; alerts keep their severity. Deleted with it: `reportDeliveryStatus`, a ready-made mapper for Delivered/Delayed/Failed pills that nothing called and the wire cannot feed — keeping it is how the invented "Report accepted by mail provider" string got there the first time. A contract test looping over `high`/`medium`/`low` for report deliveries was proving something about inputs the wire cannot produce; retargeted at the real three.
- **HELD, server-side, and it is the second half of the owner's rule:** the mobile Reports list is scoped to **tenant but NOT to site**. `MobileNotification` does carry a scope object and the inbox projects `siteId` onto every row, but the report-delivery producer `toReportMobileEvent` never sets it, so there is nothing to filter on. Until a canonical `siteId` is carried additively through that source event, a phone user sees every report their principal can read regardless of which site is selected. A code comment claiming "nothing on the wire carries it" was false and is corrected in place.
- **NOT deleted, deliberately:** `tools/architecture/**` (~201 files) — refused twice by a safety control, and refused a third time this run when a subagent tried to route it. **Correct block; the operator runs that one.** And the six recording-export worker RPC handlers — no caller, but recordings is failing on device and undiagnosed, so removing them destroys evidence.
- **Verified by hand on the committed tree:** contracts:check 284/281/59, architecture:guardrails exit 0, contracts:guardrails exit 0, check:i18n exit 0, check-large-files PASS, mobile typecheck exit 0, mobile contract 562 tests / 561 pass / 1 skipped, **mobile render 70 suites / 573 tests on two consecutive clean runs**, web 77 suites / 401 tests, alerts build + 170/170. The render suite failed once before those two runs — same flake recorded in MOBILE-003, not a break.

---

## Where the rest of this log lives

Trimmed 2026-08-01 from 1303 lines to keep subagents alive: this file is `@`-imported
by `CLAUDE.md` and so is loaded into every agent spawned in this repo.

- Dated entries 2026-07-18 .. 2026-08-01 and the full mobile-v2 session log moved to the
  top of `context/CURRENT_TASK.archive.md`, verbatim.
- Entries before 2026-07-18 remain in `context/archive/CURRENT_TASK-2026-06-30-to-2026-07-17.md`.
- Neither is auto-loaded. Read the slice you need by line range — see the memory map in `CLAUDE.md`.

---

## OWNER REQUIREMENT, ACCEPTED AND DEFERRED — fingerprint as a credential, not a session resume

**Decided 2026-07-31 by the product owner. Do it later, but do not lose it, and do not let
intervening work make it harder.**

Today the fingerprint unlocks a session the app is already holding. That is why signing out
removes the enrolment: `useAuthController.ts:945-950` calls `runtime.biometric.disable()`
alongside `logoutCurrentSession()`, and it has to — the sealed refresh token is revoked by that
logout, so an enrolment left behind would point at dead authority and reproduce the loop that
`a73e70ed` fixed.

**What the owner actually wants:** the fingerprint replaces typing a username and password at the
sign-in screen, the way banking apps behave. Enable it once; from then on arriving at sign-in
offers the fingerprint and that alone gets them in. Signing out must therefore **keep** the
enrolment.

That is a different mechanism, not a tweak:

- a durable, device-bound credential that is safe to survive an explicit sign-out — not a copy of
  a session that logout revokes;
- server-side device registration, so the phone can present that credential and be issued a fresh
  session without a password;
- an explicit "forget this phone" control, both on the device and server-side, because a
  credential that outlives sign-out must be revocable;
- a decision on what sign-out then means — end this session but keep this phone trusted.

Needs server work, so it is blocked behind the same hold as the rest. **Design the auth work in
the meantime so it can carry this** — treat "the owner had to type a password again" as a product
failure, not merely a safe fallback.

## REMAINING WORK, in order

1. **Review pass over this session's tracks** — the owner asked for each track reviewed after
   implementation. Not yet done for: UX fix pass (63 files), Inter sweep, render repairs. Phase-1
   blocker work WAS reviewed. Cheap: read-only agents over committed diffs.

2. **Three known-open product defects, none started:**
   - **Home hides everything when no site can be named** — `HomeNavigator`'s isEmpty rule is
     `sites.length === 0`, blanking numbers, attention list, and all three doors for a tenant
     with live cameras and 78 alerts. **Most serious one left.**
   - **`AlertCard` still paints High and Critical identically** via its own `StatusTone` union.
     Chip rail fixed; alert rows below it were not.
   - **Palette needs `dangerHigh`/`dangerHighSoft`** — design's own High orange
     (`Veyviz Mobile v2.dc.html` line 1245) darkened to clear 4.5:1 against `surface` and its own
     soft fill, same recipe tokens.ts already uses for six other accents.
     `checkV2Contrast.mjs`'s hardcoded STATUSES list must gain the new name. `dangerHigh` tone
     key already exists as the hook.

3. **Native rebuild of the dev client** — WebRTC video, SVG icons, FLAG_SECURE, and the light
   splash all need it: `cd E:/vz`, sync changed files (never `rm -rf src` while Metro watches),
   `npx expo prebuild --platform android --clean --no-install`, then build. E:/vz exists because
   long worktree paths break CMake.

4. **On-device proof** (needs the owner present — every reload costs a sign-in): Live shows a
   real frame · fingerprint is one gesture with a one-minute grace · cross-tab taps arrive ·
   alerts page past 50, acknowledge, and open evidence · no business name shown as a slug. Read
   screen text with `uiautomator dump`; never claim a result from a screenshot.

5. **Persona testing**, never done: anxious first-time owner, daily triager, large-font older
   user, colour-blind user, intermittent-connectivity user.

6. **Named but never run:** `/qa`, `/design-review`, `/careful`, `/design-consultation`,
   `/devex-review`, `/document-generate`, `/skillify`.

## Working rules — commit discipline, model caps, fixture-vs-wire

Full narrative and incident detail archived (see memory map). Standing rules still in force:

- Commit and update this file at every stage boundary (one workflow finishing, one gate
  passing) — not when convenient, not only at the end. Once a session limit hits, nothing
  further is possible.
- Set `model` on every subagent, always. Cap fan-out (≤ ~5 concurrent — six hits rate limits);
  do the arithmetic first.
- One file per agent on Sonnet — a whole area (20+ findings, 40KB context) blows its window.
  Sequential inside a directory bucket, or two agents race the same file.
- Never `git add -A` (350MB of binaries + hook wipes tree). Small batches; lint-staged OOMs.
- PowerShell here-strings break the Bash tool — use `git commit -F -` heredoc. MSYS:
  `MSYS2_ARG_CONV_EXCL='*'` for adb paths. rtk compresses aggressively — `rtk proxy` for output
  you must see verbatim. checkV2Tokens scans comments too — a hex in a comment fails the gate.
- `react-native-safe-area-context`'s EdgeInsets type resolves to `{}` under this tsconfig — use
  `design-system/safeArea.ts` (`useScreenInsets`), never the raw context.
- jest.setup.ts has no expo-notifications mock — push registration is lazily loaded so
  `requireNativeModule('ExpoBadgeModule')` doesn't throw under jest-expo.
- **Verify against the wire, never a fixture** — every mobile fixture checked here has encoded
  a shape the server never sends (latest: a refresh stub returning the session it was asked to
  renew). Capture first: `cd /e/vz && node rn-fetch.js install|dump`, `node sweep.js`,
  `node shape2.js`, `node rn-reload.js`. Captured truths (2026-07-28, tenant kgf-studio):
  `/live/cameras` nests under identity/location with sourceStatus and capabilities.live;
  `/cameras` is flat with status "unknown" ×5; alert vocab is new|ack|closed (NO "open"), rollup
  78 = new:77 ack:1, high:77 medium:1; `/lpr/visits/search` 201 total:0 (server scope bug, fix
  uncommitted); preview tickets 201.

## How to run it

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs

# E:/vz is the short-path build workspace (CMake dies on worktree path length).
cd E:/vz && EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 EXPO_PUBLIC_API_BASE_URL=https://app.veyviz.com \
  npx expo start --dev-client --port 8081
```

## Standing constraints

- Match score withheld end to end; never displayed, inferred, or given a field.
- Number plates are personal data; masking is the default (list shows last 2 chars only).
- Never render an internal identifier or machine key; business name absent > slug shown.
- Tenant isolation absolute. Server changes additive only. **Deploy nothing.**
- Mobile store release NO_GO until operator supplies: Play Console + app entry
  (ai.veyviz.mobile.v1), Android signing key, Expo account/project, Apple Developer Program,
  FCM/APNs. Push stays no-send; never claim a delivery.
- `kgf-studio-admin@veyviz.com` should be rotated; the session token pasted in an old
  transcript should be invalidated.
