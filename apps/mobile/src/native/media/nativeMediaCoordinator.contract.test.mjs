import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const coordinatorUrl = new URL('./nativeMediaCoordinator.ts', import.meta.url);
const appUrl = new URL('../NativeApp.tsx', import.meta.url);
const recordingSurfaceUrl = new URL('./NativeRecordingVideoSurface.tsx', import.meta.url);
const sdPreviewHookUrl = new URL('../hooks/useNativeSdPreview.ts', import.meta.url);

test('SD preview cannot remain connecting forever without a first frame', async () => {
  const source = await readFile(sdPreviewHookUrl, 'utf8');

  assert.match(source, /FIRST_FRAME_ATTEMPT_TIMEOUT_MS = 5_000/);
  assert.match(source, /FIRST_FRAME_STARTUP_DEADLINE_MS = 15_000/);
  assert.match(source, /firstFrameTimer = setTimeout/);
  assert.match(source, /setState\(\{ status: 'unavailable' \}\)/);
  assert.match(source, /Date\.now\(\) - startupStartedAt >= FIRST_FRAME_STARTUP_DEADLINE_MS/);
  assert.match(source, /startupExpired = true/);
  assert.match(source, /if \(disposed \|\| startupExpired\) return/);
  assert.match(source, /clearFirstFrameTimer\(\);\s*lastFrameAt = Date\.now\(\)/);
});

test('native coordinator binds opaque recording selection before playback and sharing', async () => {
  const source = await readFile(coordinatorUrl, 'utf8');

  assert.match(source, /new NativeMediaSelectionRuntime\(\{ nonceFactory: nativeNonce \}\)/);
  assert.match(source, /replaceOrderedBffState\(resourceType, ids\)/);
  assert.match(source, /createSelectionHandle\('recording', index\)/);
  assert.match(source, /prepareRecordingPlayback\(\{\s*selectionHandle:/);
  assert.doesNotMatch(source, /shareOriginalRecordingClip\(/);
  assert.match(source, /Complete the authorized recording export before sharing/);
  assert.doesNotMatch(source, /console\.(?:log|warn|error)/);
});

test('native coordinator enforces SD WHEP and completes export download or native share', async () => {
  const source = await readFile(coordinatorUrl, 'utf8');

  assert.match(
    source,
    /prepareLivePlayback\(\{[\s\S]*cameraId,[\s\S]*resourceId: exact\?\.resourceId\.trim\(\),[\s\S]*agentId: exact\?\.agentId\.trim\(\),[\s\S]*quality: 'sd'/,
  );
  assert.match(source, /createReactNativeWebRtcVideoAdapter/);
  assert.match(source, /createNativeWhepSessionRuntimeFromEnv/);
  assert.match(source, /startRecordingExport/);
  assert.match(source, /getRecordingExportStatus/);
  assert.match(source, /downloadCompletedRecordingExport/);
  assert.match(source, /shareCompletedRecordingExport/);
  assert.match(source, /includeWatermark: false/);
  assert.doesNotMatch(source, /quality: 'hd'|format: 'zip'/);
});

test('export recovery persists only tenant-principal-scoped opaque job references', async () => {
  const source = await readFile(coordinatorUrl, 'utf8');
  assert.match(source, /EXPORT_RECOVERY_KEY/);
  assert.match(
    source,
    /tenantId: string;[\s\S]*principalId: string;[\s\S]*recordingId: string;[\s\S]*idempotencyKey: string;[\s\S]*exportId\?: string/,
  );
  assert.match(source, /await this\.restoreExportRecovery\(normalizedId\)/);
  assert.match(source, /persistExportRecovery\(\{ recordingId: normalizedId, idempotencyKey \}\)/);
  assert.match(source, /parsed\.tenantId !== scope\.tenantId/);
  assert.match(source, /parsed\.principalId !== scope\.principalId/);
  assert.match(source, /deleteItemAsync\(EXPORT_RECOVERY_KEY\)/);
  assert.doesNotMatch(source, /accessToken|refreshToken/);
});

test('native app clears private media on navigation, background, site change, logout, and unmount', async () => {
  const source = await readFile(appUrl, 'utf8');

  assert.match(source, /media\.handleAppStateChange\(nextState\)/);
  assert.match(source, /function closeDetail\(\)[\s\S]*media\.handleNavigationAway\(\)/);
  assert.match(source, /media\.clearSession\(\)/);
  assert.match(source, /useEffect\(\s*\(\) => \(\) => \{\s*void media\.clearSession\(\)/);
  assert.match(source, /<NativeLiveVideoSurface/);
  assert.match(source, /<NativeRecordingVideoSurface/);
  assert.doesNotMatch(source, /requestRecordingPlaybackToken\(session, detailRoute\.id\)/);
  assert.doesNotMatch(source, /setNotice\([^)]*(?:streamUrl|accessToken|whepEndpoint|fileUri)/);
});

test('recording playback mounts the supported native video surface with lifecycle-safe controls', async () => {
  const source = await readFile(recordingSurfaceUrl, 'utf8');

  assert.match(source, /useVideoPlayer\(props\.source/);
  assert.match(source, /instance\.staysActiveInBackground = false/);
  assert.match(source, /VideoView as unknown as React.ComponentType<VideoViewProps>/);
  assert.match(source, /<TypedVideoView/);
  assert.match(source, /nativeControls/);
  assert.match(source, /surfaceType="textureView"/);
  assert.doesNotMatch(source, /useSafeAreaInsets\(\)/);
  assert.doesNotMatch(source, /paddingTop: insets\.top|paddingBottom: insets\.bottom/);
  assert.doesNotMatch(source, /console\.(?:log|warn|error)/);
});
