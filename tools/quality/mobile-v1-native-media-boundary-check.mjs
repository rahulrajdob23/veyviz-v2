#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) throw new Error(message);
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}

function assertNotMatches(source, pattern, message) {
  if (pattern.test(source)) throw new Error(message);
}

export function runMobileV1NativeMediaBoundaryCheck() {
  const media = read('apps/mobile/src/services/mobileMediaHandoffRuntime.ts');
  const whep = read('apps/mobile/src/services/mobileWhepSessionRuntime.ts');
  const exportDownload = read(
    'apps/mobile/src/services/mobileRecordingExportDownloadRuntime.ts',
  );
  const ports = read('apps/mobile/src/services/veyvizPorts.ts');
  const mediaTests = read('apps/mobile/src/services/mobileMediaHandoffRuntime.contract.test.mjs');
  const whepTests = read('apps/mobile/src/services/mobileWhepSessionRuntime.contract.test.mjs');
  const exportTests = read(
    'apps/mobile/src/services/mobileRecordingExportDownloadRuntime.contract.test.mjs',
  );
  const portsTests = read('apps/mobile/src/services/veyvizPorts.contract.test.mjs');
  const nativeWebRtc = read('apps/mobile/src/services/mobileReactNativeWebRtcAdapter.ts');
  const nativeWebRtcTests = read('apps/mobile/src/services/mobileReactNativeWebRtcAdapter.contract.test.mjs');
  const mediaSelection = read('apps/mobile/src/services/mobileMediaSelectionRuntime.ts');
  const mediaSelectionTests = read('apps/mobile/src/services/mobileMediaSelectionRuntime.contract.test.mjs');
  const app = read('apps/mobile/App.tsx');
  const proof = read('docs/mobile-v1/native-media-proof.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const audit = read('docs/mobile-v1/final-integration-audit.md');

  assertIncludes(media, 'loadSessionOrError', 'Media runtime must require a native session.');
  assertIncludes(media, 'MOBILE_UNAUTHENTICATED', 'Media runtime must fail closed without session.');
  assertMatches(
    mediaTests,
    /does not call BFF when no native session is available[\s\S]*calls, \[\]/,
    'Media tests must prove unauthenticated media actions do not call the BFF.',
  );
  assertIncludes(
    media,
    'validateSafeNativeMediaHandoff(handoff)',
    'Media runtime must validate BFF handoff payloads before use.',
  );
  assertIncludes(
    media,
    'validateSafeNativeMediaHandoff(downloaded.data)',
    'Media runtime must validate raw downloader metadata before UI return.',
  );
  assertMatches(
    media,
    /status\.data\.status !== 'completed'[\s\S]*requestRecordingExportDownloadToken/,
    'Export download must re-read completed status before token request.',
  );
  assertIncludes(
    media,
    'Native recording export download is not configured.',
    'Export download must fail closed when native downloader is absent.',
  );

  assertIncludes(
    media,
    'shareCompletedRecordingExport',
    'Media runtime must expose a native-owned completed export share action.',
  );
  assertIncludes(
    media,
    'Native recording export share is not configured.',
    'Export share must fail closed when native share boundary is absent.',
  );
  assertIncludes(
    media,
    'stripSensitiveExportDownloadShareState',
    'Export share must scrub native share metadata before UI return.',
  );
  assertMatches(
    media,
    /shareCompletedRecordingExport[\s\S]*getRecordingExportStatus[\s\S]*status\.data\.status !== 'completed'[\s\S]*shareCompletedExport/,
    'Export share must re-read completed status before invoking native sharing.',
  );
  assertIncludes(
    mediaTests,
    'completed recording export shares through native-only downloaded export boundary',
    'Media tests must cover completed export native share.',
  );
  assertMatches(
    mediaTests,
    /shareCompletedRecordingExport[\s\S]*assert\.doesNotMatch\(JSON\.stringify\(result\), \/token\|url\|uri\|path\|gs:/,
    'Media tests must prove export share state is scrubbed from UI-visible output.',
  );

  assertIncludes(whep, "const MOBILE_API_PREFIX = '/api/mobile/v1';", 'WHEP must use Mobile BFF.');
  assertIncludes(whep, 'x-veyviz-stream-token', 'WHEP must send stream token as native header.');
  assertIncludes(
    whep,
    'Native WHEP playback requires a configured WebRTC peer adapter.',
    'WHEP must fail closed without native peer adapter.',
  );
  assertMatches(
    whep,
    /parseMobileWhepSessionId[\s\S]*MOBILE_API_PREFIX[\s\S]*\/whep\/sessions\//,
    'WHEP must accept only Mobile BFF session locations.',
  );
  assertMatches(
    whepTests,
    /https:\/\/mediamtx:8889[\s\S]*MOBILE_UPSTREAM_UNAVAILABLE/,
    'WHEP tests must reject upstream MediaMTX locations.',
  );
  assertIncludes(nativeWebRtc, "require('react-native-webrtc')", 'Native WebRTC adapter must use the installed native module.');
  assertIncludes(nativeWebRtc, 'onRemoteStreamUrl', 'Native WebRTC stream handles must remain native-owned.');
  assertIncludes(nativeWebRtcTests, 'opaque stream handle', 'Native WebRTC adapter must have stream-handle coverage.');
  assertIncludes(mediaSelection, 'selectionHandle', 'Media selection must use opaque handles.');
  assertIncludes(mediaSelection, 'snapshotNonce', 'Media selections must bind to an ordered BFF snapshot nonce.');
  assertIncludes(mediaSelectionTests, 'cross-resource handles', 'Media selection tests must reject stale or mismatched handles.');
  assertIncludes(app, 'selectionIndex', 'The App bridge must retain the selected BFF row index.');
  assertIncludes(app, 'handleAppStateChange', 'The App must stop native WHEP on background lifecycle changes.');
  assertIncludes(app, 'RTCView', 'The App must render the native remote stream outside the WebView state boundary.');
  assertMatches(
    whepTests,
    /result\.data\.token, undefined[\s\S]*result\.data\.url, undefined/,
    'WHEP tests must prove connected state excludes token and URL.',
  );

  assertIncludes(
    exportDownload,
    "const MOBILE_API_PREFIX = '/api/mobile/v1';",
    'Native export download must use Mobile BFF.',
  );
  assertIncludes(
    exportDownload,
    'x-veyviz-mobile-export-download-token',
    'Native export download must send download token as native header.',
  );
  assertIncludes(
    exportDownload,
    'Recording export download did not write media bytes.',
    'Native export download must reject zero-byte proof.',
  );
  assertIncludes(
    exportDownload,
    'Recording export download failed.',
    'Native export download must scrub thrown native errors.',
  );
  assertIncludes(
    exportDownload,
    'shareCompletedExport',
    'Native export download runtime must expose a native share/open boundary.',
  );
  assertIncludes(
    exportDownload,
    "sharingLoader: () => import('expo-sharing')",
    'Native export share/open must use Expo Sharing through an injectable native boundary.',
  );
  assertMatches(
    exportDownload,
    /downloadedFiles = new Map[\s\S]*shareCompletedExport[\s\S]*shareAsync\(downloaded\.fileUri/,
    'Native export share/open must keep file URI private inside the runtime.',
  );
  assertIncludes(
    exportTests,
    'opaque-export-token|file:\\/\\/',
    'Export tests must prove token and file URI are not exposed.',
  );
  assertIncludes(
    exportTests,
    'native export Share securely downloads when its private file is absent',
    'Export tests must cover native share/open.',
  );
  assertIncludes(
    exportTests,
    'assert.doesNotMatch(JSON.stringify(shared), /file:\\/\\/|uri|path|opaque-export-token/i)',
    'Export tests must prove native share/open is scrubbed from UI state.',
  );

  for (const needle of [
    '/cameras/${encodePathSegment(cameraId)}/stream-token',
    '/recordings/${encodePathSegment(recordingId)}/playback-token',
    '/recordings/${encodePathSegment(recordingId)}/exports/${encodePathSegment(exportId)}/download-token',
  ]) {
    assertIncludes(ports, needle, `Native ports must expose Mobile BFF path ${needle}.`);
  }
  assertMatches(
    portsTests,
    /\/api\/mobile\/v1[\s\S]*\/web-api|\/web-api[\s\S]*\/api\/mobile\/v1/,
    'Ports tests must cover Mobile BFF routing and web-path rejection.',
  );

  for (const needle of [
    'rememberMediaHandoffForCurrentViewOnly',
    'const streamToken = stringField(handoff, \'token\')',
    'const downloadToken = stringField(handoff, \'token\')',
    'stripSensitiveExportDownloadState',
  ]) {
    assertIncludes(media, needle, `Media runtime must preserve invariant: ${needle}.`);
  }
  assertMatches(
    mediaTests,
    /token is in remembered native handoff|remembered\[0\]\.handoff\.token/,
    'Media tests must prove tokens are native-owned, not UI-owned.',
  );
  assertMatches(
    mediaTests,
    /opaque-export-download-token[\s\S]*doesNotMatch/,
    'Media tests must prove export download token is not returned to UI.',
  );
  assertMatches(
    mediaTests,
    /localUri: 'file:\/\/\/tmp\/export\.mp4'[\s\S]*MOBILE_VALIDATION_FAILED/,
    'Media tests must reject local file URI metadata.',
  );

  for (const [label, pattern] of [
    ['rtsp', /rtsp/],
    ['mediamtx', /mediamtx/i],
    ['storage.googleapis.com', /storage\\\.googleapis\\\.com/],
    ['gs://', /gs:\\\/\\\//],
    ['signed URL keys', /signed\.\*url/i],
    ['bucket keys', /bucket/i],
    ['object key/ref/path keys', /object\.\*\(key\|ref\|name\|path\)/i],
    ['proxy path keys', /proxy\.\*path/i],
    ['download URL keys', /download\.\*url/i],
  ]) {
    assertMatches(media, pattern, `Media runtime must reject ${label}.`);
  }

  assertNotMatches(
    `${media}\n${whep}\n${exportDownload}`,
    /localStorage|sessionStorage|AsyncStorage|window\.__VEYVIZ_MOBILE_SCREEN_STATE__/,
    'Native media runtimes must not persist or inject tokens/media into WebView/offline state.',
  );

  for (const doc of [proof, readiness, audit]) {
    assertIncludes(doc, '/api/mobile/v1', 'Docs must preserve Mobile BFF-only boundary.');
    assertMatches(
      doc,
      /RTSP|MediaMTX|storage|bucket|signed URL|\/web-api/i,
      'Docs must forbid raw stream/storage/web references.',
    );
  }
  assertIncludes(
    proof,
    'Do not treat these contract checks as device proof.',
    'Native media proof must not equate local contracts with device proof.',
  );
  assertIncludes(
    proof,
    'recording.shareExport',
    'Native media proof must document the G09 recording.shareExport action.',
  );
  assertIncludes(
    readiness,
    'recording.shareExport',
    'Release readiness must document the G09 recording.shareExport action.',
  );
  assertIncludes(
    readiness,
    'Release still needs a concrete native WebRTC peer adapter/library',
    'Readiness doc must keep real native media proof incomplete.',
  );
  assertIncludes(
    audit,
    'Real device proof is still missing.',
    'Final audit must keep real device proof incomplete.',
  );

  return { status: 'passed', checks: 60 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1NativeMediaBoundaryCheck();
    console.log(`mobile-v1-native-media-boundary PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-native-media-boundary FAILED: ${error.message}`);
    process.exit(1);
  }
}
