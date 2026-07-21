# Checkback 0 Artifacts

## `git cat-file -e e8d152329d7756109d7828fd859deee4d6333f7a^{commit}`

_(Command executed successfully, no output)_

## `git cat-file -e 9cc566ca1c69b9bed3c717d678f1110bdd304b4d^{commit}`

_(Command executed successfully, no output)_

## `git show -s --format="%H%n%P%n%D%n%s" e8d152329d7756109d7828fd859deee4d6333f7a`

```
e8d152329d7756109d7828fd859deee4d6333f7a
4583c10e83daa3a1e91420bf37aa87ac8eaee839
HEAD -> codex/mobile-native-reconciliation-v2, origin/codex/mobile-release-closure-integration-v1, codex/mobile-release-closure-integration-v1
fix(mobile): present truthful operational controls
```

## `git merge-base e8d152329d7756109d7828fd859deee4d6333f7a 9cc566ca1c69b9bed3c717d678f1110bdd304b4d`

```
9cc566ca1c69b9bed3c717d678f1110bdd304b4d
```

## `git diff --stat 9cc566ca1c69b9bed3c717d678f1110bdd304b4d..e8d152329d7756109d7828fd859deee4d6333f7a`

```
 .../media/mobileMediaPresentationAdapters.ts       | 211 +++++
 .../nativeLiveGridPlaybackPool.contract.test.mjs   | 248 ++++++
 .../src/native/media/nativeLiveGridPlaybackPool.ts | 466 +++++++---
 .../src/native/media/nativeLiveGridStopArbiter.ts  |  43 +
 ...ativeLiveLifecycleCoordinator.contract.test.mjs |  15 +
 .../native/media/nativeLiveLifecycleCoordinator.ts |  27 +
 .../src/native/media/nativeMediaCoordinator.ts     |   6 +-
 .../presenters/cameraNavigationPresentation.ts     |  36 +
 .../src/native/presenters/mobileLnprQueryIntent.ts |  87 ++
 .../presenters/notificationResolverFailure.ts      |  40 +
 .../src/native/proof/NativeStitchProofHarness.tsx  |  14 +-
 apps/mobile/src/native/screens/AlertsScreen.tsx    |  22 +-
 apps/mobile/src/native/screens/AnalyticsScreen.tsx | 284 ++++---
 apps/mobile/src/native/screens/DashboardScreen.tsx |  77 +-
 .../src/native/screens/EvidenceViewerScreen.tsx    |  54 +-
 .../src/native/screens/ExportWorkflowScreen.tsx    |   2 -
 .../screens/Lane5Stabilization.contract.test.mjs   | 124 +++
 apps/mobile/src/native/screens/LiveScreen.tsx      |  96 ++-
 apps/mobile/src/native/screens/LnprScreen.tsx      |  56 +-
 .../native/screens/NotificationResolverScreen.tsx  |  27 +-
 .../screens/OperationalScreens.contract.test.mjs   |  59 +-
 .../mobile/src/native/screens/RecordingsScreen.tsx |  46 +-
 apps/mobile/src/native/screens/SettingsScreen.tsx  | 141 ++-
 .../native/screens/details/AlertDetailScreen.tsx   |  71 +-
 .../native/screens/details/CameraDetailScreen.tsx  |  66 +-
 .../screens/details/RecordingDetailScreen.tsx      | 114 ++-
 .../screens/details/details.contract.test.mjs      |  11 +-
 apps/mobile/src/services/canonicalModels.ts        |   4 +-
 .../mobileDeviceIdentity.contract.test.mjs         | 268 +++---
 apps/mobile/src/services/mobileDeviceIdentity.ts   | 115 +--
 .../src/services/mobileLiveLifecycleTrace.ts       |  75 ++
 .../mobilePrivateThumbnailCache.contract.test.mjs  |  99 +++
 .../src/services/mobilePrivateThumbnailCache.ts    | 196 +++++
 .../src/services/mobileWhepSessionRuntime.ts       |  15 +
 .../src/services/veyvizPorts.contract.test.mjs     |  26 +
 apps/mobile/src/services/veyvizPorts.ts            |  59 +-
 .../src/stitch/bridgeRuntime.contract.test.mjs     |   8 +
 apps/mobile/src/stitch/screenStateBindings.ts      |   6 +-
 .../focused/cameraNavigationPresentation.test.ts   |  31 +
 .../tests/render/alerts-screen.render.test.tsx     |   5 +-
 .../render/dashboard-analytics.render.test.tsx     |  48 +-
 .../live-dashboard-presentation.render.test.tsx    | 115 +++
 .../tests/render/live-screen.render.test.tsx       | 297 ++++++-
 .../native-app-hook-structure.render.test.tsx      |  45 +
 .../native-live-grid-stop-arbiter.render.test.tsx  |  52 ++
 .../operational-stitch-families.render.test.tsx    |   8 +-
 apps/web/app/[locale]/alerts/page.tsx              |  69 +-
 apps/web/app/[locale]/inventory/page.tsx           | 258 +++---
 apps/web/app/[locale]/reports/page.tsx             |  91 +-
 apps/web/app/[locale]/settings/page.tsx            |   2 +
 apps/web/components/dashboard/hub-dashboard.tsx    |  18 +-
 apps/web/components/layout/top-bar.tsx             |   2 +
 apps/web/components/providers/pwa-provider.tsx     |  27 +-
 apps/web/components/pwa/pwa-install-entry.tsx      |  74 ++
 .../components/watchlist/watchlist-workspace.tsx   | 163 ++--
 apps/web/hooks/use-mock-data.ts                    |  49 +-
 apps/web/i18n/messages/ar.json                     |  16 +-
 apps/web/i18n/messages/dashboard.ts                |  23 +-
 apps/web/i18n/messages/en.json                     |  26 +-
 apps/web/i18n/messages/inventory.ts                |   6 +
 apps/web/i18n/messages/pwa.ts                      |   8 +
 apps/web/lib/camera-stream-policy.spec.ts          | 107 +++
 apps/web/lib/camera-stream-policy.ts               |  83 ++
 apps/web/lib/customer-stabilization-web.spec.ts    |  43 +
 apps/web/lib/delivery-truth.spec.ts                |  20 +
 apps/web/lib/delivery-truth.ts                     |  38 +
 apps/web/lib/pwa/install-state.spec.ts             |  18 +
 apps/web/lib/pwa/install-state.ts                  |  12 +
 apps/web/lib/report-delivery-status.spec.ts        | 125 ++-
 apps/web/lib/report-delivery-status.ts             |  89 +-
 apps/web/lib/watchlist-visible-refresh.spec.ts     |  90 ++
 apps/web/lib/watchlist-visible-refresh.ts          |  54 ++
 apps/web/tests/e2e/watchlist.spec.ts               |  19 +-
 .../latest/architecture-inventory.json             |  10 +-
 .../architecture/latest/architecture-inventory.md  |   8 +-
 .../pukalakkatt-f22-phase2-redacted.log            | Bin 0 -> 103564 bytes
 .../pukalakkatt-f22-v43-home1-redacted.log         | Bin 0 -> 44124 bytes
 .../pukalakkatt-f22-v44-home1-redacted.log         |  34 +
 context/CURRENT_TASK.md                            |  21 +
 context/DECISIONS.md                               |   9 +
 docs/mobile-v1/checkback-1-wave-a-baseline.md      |  65 ++
 .../checkback-2-parallel-source-completion.md      |  43 +
 .../mobile-v1/checkback-3-integrated-android-rc.md | 112 +++
 docs/mobile-v1/checkback-3a-acceptance-ledger.csv  |  28 +
 docs/mobile-v1/checkback-3a-track-f-evidence.md    | 147 ++++
 .../checkpoint-0-customer-release-stabilization.md | 245 ++++++
 .../checkpoint-0-mobile-route-catalogue.csv        |  47 +
 .../checkpoint-0-screen-component-matrix.csv       |  54 ++
 .../customer-stabilization-defect-register.md      |  24 +
 .../mobile-v1/lane-2-wave-a-live-telemetry-plan.md |  80 ++
 ...ne-7-wave-a-evidence-operator-input-manifest.md | 122 +++
 .../live-lifecycle-rca/track-a-instrumentation.md  |  52 ++
 docs/mobile-v1/track-e-recordings-owner-rca.md     |  42 +
 .../customer-stabilization-v1-3.contract.test.mjs  | 180 ++++
 libs/contracts/src/customer-stabilization-v1-3.ts  | 280 ++++++
 .../src/generated/internal-command-catalog.ts      |   8 +
 libs/contracts/src/index.ts                        |   2 +
 libs/contracts/src/mobile-v1-p0.contract.test.mjs  | 138 +++
 libs/contracts/src/mobile-v1-p0.ts                 | 221 +++++
 services/alerts/src/alert-idempotency.spec.ts      |  76 +-
 services/alerts/src/app.service.ts                 | 168 +++-
 services/alerts/src/models/delivery-job.model.ts   |  12 +
 services/alerts/src/modules/alerts-core.module.ts  |   4 +
 services/alerts/src/notification.service.ts        |   4 +-
 .../alerts-watchlist-projection-dispatcher.spec.ts |  79 ++
 .../alerts-watchlist-projection-dispatcher.ts      | 126 +++
 .../src/services/delivery-outbox.service.spec.ts   |  38 +
 .../alerts/src/services/delivery-outbox.service.ts |  79 ++
 .../src/services/watchlist-events.service.ts       |  94 +-
 .../watchlist-match-reconciliation.service.spec.ts |  35 +
 .../watchlist-match-reconciliation.service.ts      |  63 ++
 .../src/workflow/alerts-outbox.store.spec.ts       |  55 +-
 .../alerts/src/workflow/alerts-outbox.store.ts     | 102 ++-
 .../workflow/watchlist-match-projection.event.ts   |  17 +
 .../src/api/mobile/mobile-read.controller.ts       |   3 +
 .../src/mobile-experience.service.spec.ts          | 202 +++--
 .../src/mobile-experience.service.ts               | 433 +++++++++-
 .../src/services/recordings.service.spec.ts        |   1 +
 .../recordings/src/services/recordings.service.ts  |   5 +-
 .../src/domains/reports/reports.service.spec.ts    |  35 +
 .../reports/src/domains/reports/reports.service.ts |  20 +-
 services/reports/src/models/delivery-job.model.ts  |   9 +
 .../src/services/delivery-outbox.service.ts        |  71 ++
 .../src/domains/watchlist/watchlist.controller.ts  |   4 +
 .../src/domains/watchlist/watchlist.service.ts     |  21 +-
 .../src/dto/watchlist-match-projection.dto.ts      |  13 +
 .../src/services/watchlist-match-decision.spec.ts  | 111 +++
 .../src/services/watchlist-match-decision.ts       | 106 +++
 .../watchlist/src/services/watchlist.service.ts    |  33 +-
 .../watchlist/src/services/watchlist.store.spec.ts | 154 ++--
 services/watchlist/src/services/watchlist.store.ts | 133 +--
 .../quality/checkback-3a-track-f-evidence.test.mjs |  81 ++
 139 files changed, 9444 insertions(+), 1814 deletions(-)
```
