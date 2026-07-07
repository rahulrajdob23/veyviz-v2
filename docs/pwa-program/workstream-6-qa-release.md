# Workstream 6: QA and Release Management

## Repo Baseline

This deliverable is grounded in the current repo state as of March 9, 2026.

- `apps/web/playwright.config.ts`, `apps/web/playwright.responsive.config.ts`, and `apps/web/playwright.pwa.config.ts` now define the web automation surface.
- `apps/web/tests/e2e/smoke-auth.spec.ts`, `auth-entry.spec.ts`, and `local-auth.spec.ts` cover unauthenticated entry, local authenticated shell behavior, and role-sensitive redirects.
- `apps/web/tests/e2e/accessibility.spec.ts` adds browser-driven axe checks for login and core shell routes.
- `apps/web/tests/e2e/responsive-shell.spec.ts` covers responsive shell behavior across Edge, Android Chrome, and iPhone WebKit viewports.
- `apps/web/tests/e2e/pwa-assets.spec.ts` covers manifest publication, service-worker publication, offline fallback publication, layout metadata, and cached public-entry availability while offline.
- `apps/web/components/providers/app-providers.tsx` uses `serviceWorker` for MSW only when `NEXT_PUBLIC_MSW=on`, while production PWA state is handled by `apps/web/components/providers/pwa-provider.tsx`.
- The PWA baseline is implemented natively through App Router metadata and `public/sw.js`, not through a plugin wrapper.
- `azure-pipelines.yml` and `tools/quality/ci-release-gates.mjs` now define the release gate path, including the web release-signoff regression suite in `Validate`.
- `tools/quality/runtime-slo-security-check.mjs` defines current runtime latency/security thresholds.
- `tools/e2e/local-runbook-e2e.mjs` is the strongest repo-backed end-to-end regression path.
- `docker-compose.vm.yml` already includes container healthchecks, Loki, and Promtail, which should be used for release monitoring.

## Release Scope

Release signoff for `apps/web` must cover these routes and their role-sensitive behavior:

- `/login`
- `/`
- `/alerts` must switch banner content with the selected category and prioritize suspicious alerts in `All` mode.
- `/analytics` must keep alert-category filters separate from existing perimeter/location categories.
- `/live`
- `/recordings`
- `/inventory`
- `/iam`
- `/settings` must expose the alert taxonomy switcher, category-scoped `Load defaults`, and category move behavior without hardcoding operational-only types.
- `/devices`
- `/docs`
- `/reports`
- `/admin/tools/drawing`

## Support Matrix

| Platform / browser | Status for this release | Evidence in repo | Signoff rule |
| --- | --- | --- | --- |
| Windows 11 + Chrome latest | Primary supported | Playwright `chromium` project and current smoke spec | Blocking. Must pass automated smoke and manual route regression. |
| Windows 11 + Edge latest | Primary supported | Responsive Playwright project plus Chromium-adjacent app stack | Blocking. Must pass automated shell regression and manual critical-route regression. |
| macOS + Chrome latest | Secondary supported | Modern Next.js 14 app, but no macOS automation | Manual sanity required before launch. |
| macOS + Safari 17+ | Secondary supported, exploratory only | No WebKit automation or Safari-specific config/tests | Run manual sanity; do not treat as signed off if issues remain open. |
| Android Chrome latest | Responsive support only | Mobile Playwright project plus shell sheet/drawer patterns | Blocking for responsive sanity, not for install/offline capability. |
| iPhone Safari latest | Responsive support only | iPhone WebKit Playwright project plus mobile nav/panel sheets | Blocking for responsive sanity, not for install/offline capability. |
| Firefox latest | Best effort only | No Firefox project in Playwright | Exploratory only. Log issues, do not advertise Firefox-specific signoff. |

## Responsive QA Matrix

| Viewport | Routes to exercise | What must work |
| --- | --- | --- |
| `360x800` mobile portrait | `/login`, `/`, `/alerts`, `/recordings`, `/settings` | Left nav opens from hamburger, right options panel opens from icon, no clipped primary actions, dialogs/drawers close cleanly, sign out remains reachable. |
| `390x844` mobile portrait | `/live`, `/analytics`, `/reports` | Cards stack correctly, no horizontal scroll on primary layout, live tiles remain tappable, analytics side panels do not trap content off-screen. |
| `768x1024` tablet portrait | `/`, `/alerts`, `/inventory`, `/iam` | Top bar remains usable, sidebar overlay/backdrop works, tables collapse without losing key labels, CRUD dialogs remain fully scrollable. |
| `1024x768` tablet landscape | `/live`, `/recordings`, `/settings` | Filters remain visible, drawer and sheet transitions do not overlap each other, focus returns to the trigger after close. |
| `1280x800` laptop | `/`, `/alerts`, `/analytics`, `/live` | Hover-expand sidebar works, core dashboards fit without overlap, no hidden controls behind sticky headers. |
| `1440x900` desktop | `/`, `/analytics`, `/inventory`, `/settings` | Desktop sidebar plus context panel layout works, long tables and forms scroll correctly, admin routes remain stable. |

### Responsive Blocking Defects

- Any horizontal scroll on `body` for the routes above.
- Any unreachable action caused by sticky headers, mobile sheets, or drawers.
- Any modal, drawer, or sheet that cannot be closed with visible controls.
- Any admin CRUD form whose primary submit action is hidden below an unscrollable container.

## Accessibility QA

Current repo strength is semantic labeling in many controls (`aria-label`, `aria-current`, Radix dialog/sheet primitives, visible `focus-visible` styles) plus browser-driven axe smoke coverage for login and core shell routes. Current gap is still the lack of deeper CI-enforced route-by-route keyboard and screen-reader coverage. Release signoff should therefore use the checklist below.

### Blocking Accessibility Checks

- Keyboard-only flow: `/login` -> sign in -> `/` -> `/alerts` -> profile menu -> sign out.
- Mobile keyboard flow: open left nav sheet, open right options sheet, close both with `Esc` and close buttons.
- Dialog/drawer flow: inventory dialogs, recordings drawer, alerts sheet, settings dialogs.
- Settings flow: alert taxonomy category switcher, type creation, and category move actions must remain keyboard reachable.
- Focus visibility: nav links, top bar controls, buttons, inputs, tabs, and dialog close buttons must show focus state.
- Focus order: focus must move into dialogs/sheets and return to the trigger after close.
- Screen reader labels: PTZ controls, camera fullscreen actions, profile menu button, nav items, close buttons.
- Text alternatives: alert snapshots, floor plans, and logos must expose useful alt text.
- Zoom and reflow: verify `200%` zoom on `/alerts` and `/settings`, plus `400%` zoom on `/login`, without losing primary actions.
- Contrast spot-check: alert severity chips, amber site-registration warning, muted text on cards, theme toggle, and sidebar active state.

### Required Manual Evidence

- One keyboard-only recording from desktop Chrome.
- One mobile screen-reader spot-check on iPhone Safari or Android Chrome.
- One list of any remaining accessibility defects with severity and route.

## Automated Coverage Today

| Suite | Command | Coverage focus |
| --- | --- | --- |
| Entry + auth smoke | `pnpm --filter @veyviz/web test:e2e:smoke` | login redirects, stale-session cleanup, local authenticated shell, role-sensitive access |
| Accessibility smoke | `pnpm --filter @veyviz/web test:e2e:a11y` | axe regression on `/login`, `/`, and `/settings` |
| Responsive shell smoke | `pnpm --filter @veyviz/web test:e2e:responsive` | shell overflow, navigation/options reachability, focus restoration across Edge/Android/iPhone |
| PWA publication + offline entry | `pnpm --filter @veyviz/web test:e2e:pwa` | manifest, icons, service worker, offline fallback, cached public-entry availability |
| Aggregate local signoff | `pnpm --filter @veyviz/web test:e2e:release-signoff` | sequential smoke + a11y + responsive + PWA verification |

## Install, Update, and Offline QA

The current web app has an installable PWA baseline. Release criteria must validate that baseline and keep the offline scope intentionally narrow.

| Capability | Current repo state | QA action | Release rule |
| --- | --- | --- | --- |
| Web app manifest | Exported from `apps/web/app/manifest.ts` and linked from root layout | Verify `manifest.webmanifest` is reachable with `application/manifest+json` and expected icons/start URL | Blocking. Installability claims require this to remain published. |
| Install prompt | Implemented in `PwaProvider` and surfaced through `PwaStatus` when supported by the browser | Validate CTA appears only when supported and does not appear on excluded/public routes | Blocking for launch messaging about installation. |
| Production service worker | Implemented in `apps/web/public/sw.js`; MSW remains opt-in for local mocking only | Verify release env keeps `NEXT_PUBLIC_MSW=off`, `sw.js` is published, and no `/mockServiceWorker.js` registration occurs in production | Blocking. Shipping MSW instead of the production service worker is a release failure. |
| Update flow | Implemented through waiting-worker detection and explicit reload action | After deploying build N+1, validate update-available UI and successful refresh into the new build | Blocking for the PWA launch path. |
| Offline shell | Supported through `offline.html` plus safe navigation fallback | Simulate offline and confirm shell navigation falls back to the offline page rather than cached authenticated HTML | Blocking for security posture. |
| Cached data reuse | Limited to explicit queue/snapshot storage; protected APIs remain uncached in the SW | Verify reconnect restores live data on `/alerts`, `/live`, and `/recordings`, and queued report-recipient changes replay successfully | Offline continuity is limited to approved workflows only. |

## Performance Gates

### Hard Gates Already Backed By Repo Automation

| Gate | Command / source | Pass criteria |
| --- | --- | --- |
| Workspace release gates | `pnpm run check:ci-release-gates -- --mode=release --hardening-profile=prod` | Must pass on `main`. |
| Runtime SLO and security smoke | `node tools/quality/runtime-slo-security-check.mjs` | `gateway-health <= 1500 ms`, `login-page <= 3000 ms`, `bff-browser-block <= 2000 ms`, `query-token-rejection <= 3000 ms`, with expected statuses. |
| Runbook E2E | `node tools/e2e/local-runbook-e2e.mjs --env-file=.env.local.vm` | Must pass seeded end-to-end flow and cleanup. |
| Web image size | `node tools/docker/check-image-size.mjs` with `tools/docker/image-size-budget.json` | `local/veyviz-web:ci <= 380 MB`. |
| Container health | `docker-compose.vm.yml` healthchecks | `web`, `api-gateway-core`, `keycloak`, `mqtt-bridge`, and all domain services remain healthy after deploy. |

### Manual Performance Gates Needed For Signoff

- Chrome desktop on QA VM profile: `/login` loads without visible jank and completes initial paint within the existing 3-second runtime budget.
- Authenticated routes `/`, `/alerts`, `/live`, and `/recordings` must render and accept first interaction without browser tab crash, blank panels, or repeated spinners.
- `/analytics` and `/live` must survive five minutes of use without runaway memory symptoms, repeated reconnect storms, or unusable frame drops.
- Release notes should attach one manual Lighthouse or Chrome Performance capture for `/login` and `/` until automated web-vitals gating exists.

## Staged Rollout Plan

This repo is currently oriented around a single VM Docker Compose deployment, so rollout must be staged by environment and user cohort, not by weighted traffic split.

1. PR gate
   - Require `Validate` and `Container` stages in `azure-pipelines.yml` to pass.
   - Require `apps/web` smoke test to pass in Chromium.
2. Release candidate gate
   - Merge to `main`.
   - Require `ReleaseReadiness` stage to pass, including local stack spin-up, runtime readiness, release gates, and runbook E2E.
3. Internal canary
   - Deploy during a low-traffic window.
   - Restrict first 30 minutes to QA plus one admin and one viewer account.
   - Smoke `/login`, `/`, `/alerts`, `/live`, `/recordings`, `/settings`, `/devices`.
4. Limited operations rollout
   - Expand to one or two real operator groups or sites.
   - Watch health, logs, auth flow, alert list, live feed, and report generation for 60 minutes.
5. General availability
   - Open access to all users only after no blocking regressions, no container restarts, and no sustained 5xx spikes during the limited rollout window.

## Monitoring Signals

| Signal | Source | Healthy signal | Escalate when |
| --- | --- | --- | --- |
| Edge/API health | `https://hub.localtest.me/api/healthz` and `http://localhost:3001/api/healthz` | `200` | Any non-200 for 2 consecutive checks |
| Login page reachability | `https://hub.localtest.me/login` | `200` under runtime SLO budget | Login page exceeds 3 seconds or returns non-200 |
| Container health | `docker compose -f docker-compose.vm.yml ps` | All core containers `healthy` or `Up` as expected | Any restart loop, `unhealthy`, or exited core service |
| Web/API errors | Loki via `/logs/loki/api/v1/...` and container logs | Low steady-state warning/error volume | Sudden spike in `5xx`, uncaught exceptions, or Next.js render failures |
| Auth failures | `web`, `keycloak`, `api-gateway-core` logs | Normal login/token issuance | Repeated login redirect loops, token mint failures, or Keycloak readiness failures |
| BFF security guards | Runtime check plus `api-gateway-core` logs | Expected isolated `400/403` behavior | Sudden volume increase suggesting broken client routing or abuse |
| Live media path | `signaling`, `mqtt-bridge`, `mediamtx`, `cloud-processor` logs | Stable connections and no repeated reconnect storms | Repeated websocket failures, TURN issues, WHEP proxy errors, or stream token failures |
| Reports and notifications | `reports-service` logs and UI smoke | Report run and recipients save succeed | Repeated template/render/email failures |
| Infra pressure | Docker stats, restarts, OOM kill evidence in logs | Stable memory and CPU within VM profile | Any OOM, sustained CPU saturation, or repeated container restarts |

## Rollback Plan

### Trigger Rollback Immediately If

- `/login` or `/api/healthz` fails after deploy.
- Admin cannot reach `/settings` or `/iam`.
- Alerts, live feeds, or recordings show widespread failures for the canary cohort.
- Core services enter restart loops or unhealthy state.
- Release introduces data corruption, broken auth, or broken tenant isolation.

### Rollback Procedure

1. Freeze rollout and stop adding more users.
2. Capture evidence from Loki, `docker compose ps`, and affected route screenshots.
3. Redeploy the last known-good commit on the VM using the standard compose build path:
   - `docker compose -f docker-compose.vm.yml --env-file .env.vm up -d --build`
4. Re-run post-rollback checks:
   - `https://hub.localtest.me/api/healthz`
   - `/login`
   - `/`
   - `/alerts`
   - `node tools/quality/runtime-slo-security-check.mjs`
5. If the incident includes bad data or broken identity state, use the existing restore path instead of destructive reset:
   - `pwsh -File tools/scripts/restore-vm.ps1 -BackupDir <backup> -EnvFile .env.vm -ComposeFile docker-compose.vm.yml`
6. Do not use `docker compose down -v` as rollback. That is a destructive reset, not recovery.

## Launch Signoff Checklist

- [ ] `pnpm run check:ci-release-gates -- --mode=release --hardening-profile=prod` passed for the release candidate.
- [ ] `node tools/e2e/local-runbook-e2e.mjs --env-file=.env.local.vm` passed.
- [ ] `node tools/quality/runtime-slo-security-check.mjs` passed within current latency thresholds.
- [ ] `local/veyviz-web:ci` stayed within the `380 MB` image budget.
- [ ] Desktop Chrome regression passed across login, dashboard, alerts, analytics, live, recordings, inventory, settings, devices, and reports.
- [ ] Alert taxonomy settings, banner behavior, and category-switching smoke checks passed on the release candidate.
- [ ] Desktop Edge manual regression passed across the same blocking flows.
- [ ] Mobile responsive sanity passed on Android Chrome and iPhone Safari, with the automated shell regression suite green.
- [ ] Keyboard-only and modal/sheet accessibility checks passed.
- [ ] Release environment confirmed `NEXT_PUBLIC_MSW=off`.
- [ ] Install/offline claims in release notes, UI copy, and customer comms stay within the approved narrow scope.
- [ ] Loki logging and container health monitoring are live before production rollout starts.
- [ ] A backup exists for the target environment and the rollback owner is named.
- [ ] Canary cohort completed at least 30 minutes without blocking defects.
- [ ] Rollout owner, QA owner, and release approver have signed off.

## Open Gaps To Track After Launch

- Expand authenticated route coverage beyond the current shell-focused local-session suite.
- Add deeper accessibility checks for dialogs, drawers, and data-dense routes.
- Add explicit web-vitals or Lighthouse gating.
- Add browser-driven install/update/offline regression coverage for authenticated flows.
