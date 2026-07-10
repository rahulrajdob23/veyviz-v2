# Native Media Device Proof

## Scope

This proof covers Lane 2 native playback, recording playback handoff, and completed export download for the Expo mobile app. It is a device-proof checklist, not a backend rollout plan.

The native client must use only `/api/mobile/v1` Mobile BFF routes. Proof must not include bearer tokens, refresh tokens, stream tokens, playback tokens, export download tokens, RTSP URLs, MediaMTX hosts, signed URLs, storage bucket names, object keys, local `file://` URIs, or `/web-api` paths.

## Current Native Surfaces

- Live playback handoff:
  - Runtime: `apps/mobile/src/services/mobileMediaHandoffRuntime.ts`
  - WHEP session runtime: `apps/mobile/src/services/mobileWhepSessionRuntime.ts`
  - Native action: `media.prepareLivePlayback`
  - Expected BFF calls: stream token, then `POST /api/mobile/v1/cameras/:id/whep`
- Recording playback handoff:
  - Runtime: `apps/mobile/src/services/mobileMediaHandoffRuntime.ts`
  - Native action: `media.prepareRecordingPlayback`
  - Expected BFF call: `POST /api/mobile/v1/recordings/:id/playback-token`
- Completed export download/share:
  - Runtime: `apps/mobile/src/services/mobileRecordingExportDownloadRuntime.ts`
  - Native action: `recording.downloadExport`
  - Expected BFF calls: status, download token, then `GET /api/mobile/v1/recordings/:id/exports/:jobId/download`
  - Expected native boundary: downloaded MP4 may be shared/opened only through Expo Sharing; local `file://` URI stays private to the native runtime.

## Required Device Matrix

Record one proof row for each target before pilot release:

| Platform | Minimum proof device | Required result |
| --- | --- | --- |
| Android | Physical Android phone or representative emulator with media support | Live WHEP session reaches `connected`; completed export writes more than `0` bytes |
| iOS | Physical iPhone or simulator using the configured `react-native-webrtc` development build | Live WHEP session reaches `connected`; completed export writes more than `0` bytes |

## Evidence Template

Store long logs or screenshots under `artifacts/mobile-v1/native-media/` and reference them from `context/CURRENT_TASK.md`.

```json
{
  "capturedAt": "2026-07-08T00:00:00.000Z",
  "platform": "android|ios",
  "appVersion": "0.1.0",
  "apiBaseOrigin": "https://app.veyviz.com",
  "tenantId": "demo",
  "deviceIdPrefix": "mob_",
  "livePlayback": {
    "cameraId": "camera-id",
    "nativeAction": "media.prepareLivePlayback",
    "transport": "whep",
    "status": "connected",
    "bffSessionLocationAccepted": true,
    "artifactRef": "artifacts/mobile-v1/native-media/live-android-001.txt"
  },
  "recordingPlayback": {
    "recordingId": "recording-id",
    "nativeAction": "media.prepareRecordingPlayback",
    "playbackVariant": "mp4-proxy",
    "status": "ready",
    "artifactRef": "artifacts/mobile-v1/native-media/playback-android-001.txt"
  },
  "exportDownload": {
    "recordingId": "recording-id",
    "exportId": "export-job-id",
    "nativeAction": "recording.downloadExport",`r`n    "shareNativeAction": "recording.shareExport",
    "status": "downloaded",
    "shareStatus": "shared",
    "fileName": "recording-id-export-job-id.mp4",
    "bytesWritten": 2048,
    "artifactRef": "artifacts/mobile-v1/native-media/export-android-001.txt"
  },
  "redactionChecked": true
}
```

## Pass Criteria

- The native app is signed in through native PKCE and has a stored native session.
- Live playback uses a configured native WebRTC peer adapter; lack of adapter remains a release blocker.
- WHEP requests include bearer auth plus `x-veyviz-stream-token` and accept only Mobile BFF session locations.
- Recording playback receives only scrubbed ready state; playback tokens remain native-owned and in memory.
- Export download occurs only after status is `completed`.
- Export download uses bearer auth plus `x-veyviz-mobile-export-download-token`.
- Export download proof reports `bytesWritten > 0`; zero-byte files are not accepted as successful downloads.
- Native share/open uses the native sharing boundary only after a completed private download exists.
- Native UI/WebView state and proof artifacts contain no forbidden media, storage, token, URL, or local URI values.


## Native Device Proof Preflight Tool

Before opening a live proof window, run the safe local probe:

```powershell
node tools/mobile/mobile-native-device-proof.mjs
pnpm run check:mobile-v1:native-device-proof-tool
```

The probe writes `artifacts/mobile-v1/native-device-proof/latest/native-device-proof-preflight.json`. It discovers `adb` from `ADB_PATH`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the default Windows Android SDK path, or the repo-prepared temp path `C:\tmp\veyviz-android-platform-tools\platform-tools`. A `blocked` status is expected when no real Android/iOS device or emulator is attached. This artifact is not release proof by itself; it records whether the machine is ready to capture real native WebView screenshots/video and the remaining evidence still needed.
## Focused Local Contract Checks

Use focused checks while iterating on this lane:

```powershell
pnpm --filter @veyviz/mobile exec node --test src/services/mobileWhepSessionRuntime.contract.test.mjs
pnpm --filter @veyviz/mobile exec node --test src/services/mobileMediaHandoffRuntime.contract.test.mjs
pnpm --filter @veyviz/mobile exec node --test src/services/mobileRecordingExportDownloadRuntime.contract.test.mjs
pnpm --filter @veyviz/mobile typecheck
```

Do not treat these contract checks as device proof. They prove the native boundary behavior only.

## Remaining Blockers

- The `react-native-webrtc` adapter and Expo development-client config are selected and locally contract-tested; real iOS and Android playback still must be proven.
- A real camera WHEP offer/answer path must be captured from device or emulator.
- Export worker execution must produce a private completed MP4 before the native downloader can prove a real file.
- Native share/open has local boundary coverage through injectable Expo Sharing; real iOS/Android share-sheet proof is still pending.
- Real OIDC/device smoke, data-backed denied-path/audit matrix, push fanout, canary, UAT, and rollback proof remain outside this lane.
