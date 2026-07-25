# Onboarding: unknown

## Repository Overview

- **Files:** 5457
- **Lines:** 1502360
- **Graph nodes:** 31136
- **Graph edges:** 32773

## Languages And File Counts

- `bash`: 20 files
- `css`: 8 files
- `html`: 67 files
- `javascript`: 20 files
- `json`: 1310 files
- `kotlin`: 2 files
- `markdown`: 785 files
- `python`: 15 files
- `sql`: 1 files
- `toml`: 1 files
- `typescript`: 1735 files
- `unknown`: 1001 files
- `xml`: 8 files
- `yaml`: 484 files

## Architecture Modules

- `.agents`: 132 files
- `.codex`: 3 files
- `.github`: 1 files
- `.husky`: 2 files
- `.playwright-mcp`: 1 files
- `apps`: 1083 files
- `artifacts`: 459 files
- `backups`: 10 files
- `context`: 5 files
- `deploy`: 492 files
- `docker`: 16 files
- `docs`: 622 files
- `examples`: 1 files
- `keycloak`: 12 files
- `libs`: 122 files
- `logs`: 2 files
- `plugins`: 3 files
- `rendered`: 20 files
- `root`: 72 files
- `runtime`: 1 files
- `scripts`: 3 files
- `services`: 1582 files
- `tools`: 733 files
- `vm-setup`: 12 files

## Entry Points

- `services/live-transcoder/main.py`
- `services/live-transcoder/main.py`
- `services/live-transcoder/main.py`

## Public Interfaces

- `apps/mobile-next/android/app/src/main/java/com/veyviz/mobilenext/MainActivity.kt`
- `apps/mobile-next/android/app/src/main/java/com/veyviz/mobilenext/MainApplication.kt`
- `apps/mobile-next/app/(tabs)/lnpr.tsx`
- `apps/mobile-next/app/(tabs)/recordings.tsx`
- `apps/mobile-next/app/(tabs)/recordings.tsx`
- `apps/mobile-next/app/evidence/[alertId].tsx`
- `apps/mobile-next/app/evidence/[alertId].tsx`
- `apps/mobile-next/app/index.tsx`
- `apps/mobile-next/app/live/[cameraResourceId].tsx`
- `apps/mobile-next/app/lnpr/[visitId].tsx`
- `apps/mobile-next/app/login.tsx`
- `apps/mobile-next/app/offline.tsx`
- `apps/mobile-next/app/session-expired.tsx`
- `apps/mobile-next/app/tenant.tsx`
- `apps/mobile-next/app/tenant.tsx`
- `apps/mobile-next/src/auth/nativeCredentialLoginPolicy.ts`
- `apps/mobile-next/src/auth/pkceLoginPolicy.ts`
- `apps/mobile-next/src/auth/pkceLoginPolicy.ts`
- `apps/mobile-next/src/auth/pkceLoginPolicy.ts`
- `apps/mobile-next/src/auth/pkceLoginPolicy.ts`
- `apps/mobile-next/src/features/alerts/PrivateAlertImage.tsx`
- `apps/mobile-next/src/features/alerts/PrivateAlertVideo.tsx`
- `apps/mobile-next/src/features/alerts/alertContracts.ts`
- `apps/mobile-next/src/features/alerts/alertContracts.ts`
- `apps/mobile-next/src/features/alerts/alertContracts.ts`
- `apps/mobile-next/src/features/alerts/alertContracts.ts`
- `apps/mobile-next/src/features/alerts/alertFilterReferences.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`
- `apps/mobile-next/src/features/alerts/alertPolicy.ts`

## Recommended Reading Order

1. `services/live-transcoder/main.py`
2. `apps/mobile-next/android/app/src/main/java/com/veyviz/mobilenext/MainActivity.kt`
3. `apps/mobile-next/android/app/src/main/java/com/veyviz/mobilenext/MainApplication.kt`
4. `apps/mobile-next/app/(tabs)/lnpr.tsx`
5. `apps/mobile-next/app/(tabs)/recordings.tsx`
6. `apps/mobile-next/app/evidence/[alertId].tsx`
7. `apps/mobile-next/app/index.tsx`
8. `apps/mobile-next/app/live/[cameraResourceId].tsx`
9. `apps/mobile-next/app/lnpr/[visitId].tsx`
10. `apps/mobile-next/app/login.tsx`
11. `apps/mobile-next/app/offline.tsx`
12. `apps/mobile-next/app/session-expired.tsx`
13. `apps/mobile-next/app/tenant.tsx`
14. `apps/mobile-next/src/auth/nativeCredentialLoginPolicy.ts`
15. `apps/mobile-next/src/auth/pkceLoginPolicy.ts`
16. `apps/mobile-next/src/features/alerts/PrivateAlertImage.tsx`
17. `apps/mobile-next/src/features/alerts/PrivateAlertVideo.tsx`
18. `apps/mobile-next/src/features/alerts/alertContracts.ts`
19. `apps/mobile-next/src/features/alerts/alertFilterReferences.ts`
20. `apps/mobile-next/src/features/alerts/alertPolicy.ts`
21. `apps/mobile-next/src/features/alerts/privateAlertMediaCache.ts`
22. `apps/mobile-next/src/features/analytics/analyticsPolicy.ts`
23. `apps/mobile-next/src/features/camera/cameraDetailPolicy.ts`
24. `apps/mobile-next/src/features/camera/cameraRelatedItems.ts`
25. `apps/mobile-next/src/features/dashboard/dashboardPolicy.ts`
26. `apps/mobile-next/src/features/dashboard/live/DashboardLivePreview.tsx`
27. `apps/mobile-next/src/features/dashboard/live/dashboardLivePreviewPolicy.ts`
28. `apps/mobile-next/src/features/live/LiveLifecycleBridge.tsx`
29. `apps/mobile-next/src/features/live/LiveVideoSurface.tsx`
30. `apps/mobile-next/src/features/live/livePresentation.ts`
31. `apps/mobile-next/src/features/live/liveStreamStore.ts`
32. `apps/mobile-next/src/features/live/liveSurfacePresentation.ts`
33. `apps/mobile-next/src/features/lnpr/lnprPolicy.ts`
34. `apps/mobile-next/src/features/notifications/notificationPolicy.ts`
35. `apps/mobile-next/src/features/recordings/SecureRecordingThumbnail.tsx`
36. `apps/mobile-next/src/features/recordings/privateRecordingMedia.ts`
37. `apps/mobile-next/src/features/recordings/recordingPresentation.ts`
38. `apps/mobile-next/src/features/session/sessionPurge.ts`
39. `apps/mobile-next/src/features/settings/settingsPolicy.ts`
40. `apps/mobile-next/src/navigation/BootstrapGate.tsx`

## Complexity Hotspots

- `services/graphify-out/graph.json`: 1467351 tokens, 3265 symbols
- `docs/security/sbom.cdx.json`: 1403121 tokens, 3108 symbols
- `services/graphify-out/graph.html`: 1189482 tokens, 13 symbols
- `apps/graphify-out/graph.json`: 491694 tokens, 1098 symbols
- `apps/graphify-out/graph.html`: 418183 tokens, 13 symbols
- `pnpm-lock.yaml`: 370406 tokens, 769 symbols
- `context/CURRENT_TASK.md`: 222662 tokens, 460 symbols
- `artifacts/releases/20260315-161606/playwright-report/index.html`: 198512 tokens, 25 symbols
- `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml`: 132944 tokens, 253 symbols
- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml`: 130947 tokens, 249 symbols
- `docs/security/asvs/v5.0.0-L2/matrix.json`: 75768 tokens, 167 symbols
- `services/analytics/src/services/analytics.service.ts`: 64699 tokens, 259 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/df2f46885ce398c7828db5da87e97a547a09f7956ca5cc432b9252e0326349b9.json`: 63320 tokens, 141 symbols
- `package-lock.json`: 55414 tokens, 116 symbols
- `apps/mobile/src/native/NativeApp.tsx`: 51806 tokens, 325 symbols
- `services/graphify-out/analysis.json`: 51313 tokens, 114 symbols
- `docs/security/asvs/v5.0.0-L2/matrix.csv`: 51060 tokens, 127 symbols
- `services/analytics/src/services/analytics-queries.service.ts`: 50169 tokens, 162 symbols
- `docs/security/asvs/v5.0.0-L2/manual-overrides.v5.json`: 49036 tokens, 108 symbols
- `services/reports/src/services/reports.service.ts`: 45627 tokens, 139 symbols
- `docs/security/asvs/v5.0.0-L2/manual-overrides.json`: 42758 tokens, 95 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/d8e3daf00696df25a45ba45496dc0de0df05994fa23ee740bf96ce9da6a4cc38.json`: 41671 tokens, 93 symbols
- `services/analytics/src/services/analytics.service.spec.ts`: 39559 tokens, 90 symbols
- `docs/security/asvs/v5.0.0-L2/matrix.md`: 39401 tokens, 96 symbols
- `tools/security/asvs/pinned/v5.0.0/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json`: 39310 tokens, 88 symbols
- `services/operations-ledger/src/domain/operations-ledger-domain.service.ts`: 38931 tokens, 151 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/4110e69315264f539e497cb95eda66253a06c0714315ba38ac9893e5b562f83b.json`: 38397 tokens, 86 symbols
- `services/iam/src/domain/iam.service.ts`: 36032 tokens, 150 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/601b5cbb70f5acea1969a3ea6054907299dc634b524880251982773be758c4ed.json`: 34732 tokens, 78 symbols
- `apps/web/components/drawing/VideoCanvasOverlay.tsx`: 34726 tokens, 271 symbols
- `services/alerts/src/app.service.ts`: 34525 tokens, 129 symbols
- `tools/deploy/helm-runtime-chart.test.mjs`: 34081 tokens, 101 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/b7819fdbd520d035ac62aa46fca73dd45c41df9205dc4ad6d4265f82d9143024.json`: 32105 tokens, 72 symbols
- `tools/security/asvs/pinned/v5.0.0/OWASP_Application_Security_Verification_Standard_5.0.0_en.json`: 31367 tokens, 71 symbols
- `apps/web/components/dashboard/hub-dashboard.tsx`: 30186 tokens, 129 symbols
- `apps/web/app/[locale]/lnpr/page.tsx`: 28865 tokens, 208 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/a5a9e2590354b7ff89d3ee6848da4521372cf82a5aee6b1c9beed347fbe442e8.json`: 28557 tokens, 64 symbols
- `tools/quality/redis-publisher-activation-preflight.test.mjs`: 28051 tokens, 82 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/2b34bf4baf714eedc4b8c1693a45a2b764886590a2144dd339d5dbe1cf388433.json`: 28002 tokens, 63 symbols
- `services/graphify-out/.ast-cache/graphify-out/cache/f75e01494c7a9b9c6b117621aaabf04bfc5dc0ed2ab917a650f2634063b4d15e.json`: 27648 tokens, 62 symbols

## Test Surface

- `services/cloud-processor/tests/test_main.py`
- `services/live-transcoder/tests/test_main.py`
- `tools/regression/test_render_mediamtx_config.py`
- `tools/test_redis_publisher_publish_loop.py`

## Configuration Surface

- `apps/mobile-next/package.json`
- `apps/mobile-next/tsconfig.json`
- `apps/mobile/package.json`
- `apps/mobile/tsconfig.json`
- `apps/web/package.json`
- `apps/web/tsconfig.json`
- `libs/contracts/package.json`
- `libs/contracts/tsconfig.json`
- `libs/data-authority/package.json`
- `libs/data-authority/tsconfig.json`
- `libs/internal-rpc/package.json`
- `libs/internal-rpc/tsconfig.json`
- `libs/mobile-runtime/package.json`
- `libs/mobile-runtime/tsconfig.json`
- `libs/runtime-config/package.json`
- `libs/runtime-config/tsconfig.json`
- `libs/shared/package.json`
- `libs/shared/tsconfig.json`
- `package.json`
- `services/alerts/package.json`
- `services/alerts/tsconfig.json`
- `services/analytics/package.json`
- `services/analytics/tsconfig.json`
- `services/api-gateway/package.json`
- `services/api-gateway/tsconfig.json`
- `services/cloud-processor/requirements.txt`
- `services/device-identity/package.json`
- `services/device-identity/tsconfig.json`
- `services/forensics/package.json`
- `services/forensics/tsconfig.json`
- `services/iam/package.json`
- `services/iam/tsconfig.json`
- `services/integration-dispatcher/package.json`
- `services/legal/package.json`
- `services/legal/tsconfig.json`
- `services/lpr/package.json`
- `services/lpr/tsconfig.json`
- `services/mobile-experience/package.json`
- `services/mobile-experience/tsconfig.json`
- `services/mqtt-bridge/package.json`

## Generated Artifact Metadata

- **Schema version:** `1.1.0`
- **archex version:** `0.24.0`
- **Commit:** `83c3c919aa56a17f27874aa59d8e63a1af577365`
