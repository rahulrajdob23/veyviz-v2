# Track A Live Lifecycle RCA

## Baseline

- Authority branch: `codex/mobile-live-lifecycle-rca-v1`
- Baseline: `7dffe03345392d57293dee4b769782711276a6a8`
- Device proof target: Samsung Galaxy F22, Pukalakkatt tenant
- Scope: observability only; no lifecycle, restart, cleanup, session, or transport behavior change

## Rejected unproven delta

The following descendant commits are explicitly rejected as proof and were not cherry-picked:

- `27eaf05d` foreground preview restart
- `7dc4f322` Android focus recovery
- `19e28e64` activity-resume bridge
- `f454339c` delayed resume delivery

## Evidence status

## Android instrumentation build attempt

- RCA `versionCode`: 42
- Generated Kotlin includes create/start/resume/pause/stop/destroy and window-focus events tagged `VeyvizLiveTrace` with monotonic elapsed time only.
- Focused plugin contract and Mobile typecheck pass.
- APK build is blocked before application compilation by Windows `CreateProcess error=2` for Expo CMake prefab under the long pnpm worktree path.
- A `subst` drive retry still resolves the physical dependency path, producing the same failure. No APK was installed and no old-build lifecycle evidence was misclassified.

## Phase 2 physical-device result

- Exact source: `b21e6e38b3b22e35ac9bece9e8440450d787d8cb`
- Build-only worktree: `C:\tmp\vlrc-build` (detached; generated Android artifacts only)
- Device: Samsung Galaxy F22 `RZ8RB02EZ6B`
- Installed package: `ai.veyviz.mobile.v1`, `versionName=0.1.0`, `versionCode=42`
- Production-configured release APK SHA-256: `A350F62AF0EA9909865FF8DF21BE19ACE1DA501EB134FBF95768DCED5C9693CC`
- Signing certificate SHA-256: `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (debug evidence build)
- Tenant/site/camera: Pukalakkatt / `pukalakkatt-builders-edappally` / `pukalakkatt-builders-edappally-stairs-cam-01`
- Initial Live: `idle -> requesting -> connecting -> playing`; remote attached; first playable state at 11.3 seconds.
- Home 10 seconds, lock 10 seconds, Recents 10 seconds, and three repeated Home cycles all emitted native resume, RN active, and surface-active=true, but emitted no new pool generation, descriptor request, peer creation, or playback-state transition.
- Live -> Dashboard -> Live did create a fresh pool generation and returned to playing. This proves the owner route, WHEP path, camera identity, and native renderer remained functional during the same run.

### H1-H7 classification

- **H5 confirmed, primary:** foreground makes the Live surface active but does not recompute/restart the visible camera set. The cards remain mounted after the pool was stopped, so their mount-driven start path is not called again.
- **H1 supported, secondary instrumentation finding:** shutdown records capture `activeTab=Dashboard` while AppState and surface records identify `activeTab=Live`, demonstrating a stale callback closure in the shutdown path. It is not required to explain the missing restart.
- **H2 not observed:** shutdown completed before each foreground signal; no shutdown/restart overlap occurred because no restart was requested.
- **H3 not observed:** one RN background and one RN active transition occurred per cycle; native focus ordering varied normally without duplicate RN epochs.
- **H4 not observed:** RN active and surface-ready signals arrived successfully; no restart request existed to arrive early.
- **H6 not observed:** no old-generation callback mutated the pool after shutdown.
- **H7 not proven:** the hierarchy did not expose a reliable textual playback badge after resume. The stronger transport evidence already proves there was no new session attempt.

Evidence: `artifacts/mobile-live-rca/pukalakkatt-f22-phase2-redacted.log`, SHA-256 `6CEC4C39FF61AB7723E934E1385452B61A9CF3DFFD3A635B90CDC94D004CA6E9`.
