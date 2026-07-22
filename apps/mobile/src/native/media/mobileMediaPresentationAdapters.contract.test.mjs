import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const adapterUrl = new URL('./mobileMediaPresentationAdapters.ts', import.meta.url);
const evidenceScreenUrl = new URL('../screens/EvidenceViewerScreen.tsx', import.meta.url);
const alertDetailUrl = new URL('../screens/details/AlertDetailScreen.tsx', import.meta.url);
const recordingDetailUrl = new URL('../screens/details/RecordingDetailScreen.tsx', import.meta.url);
const recordingsScreenUrl = new URL('../screens/RecordingsScreen.tsx', import.meta.url);

test('media presentation adapters consume frozen P0 DTOs without generic field guessing', async () => {
  const source = await readFile(adapterUrl, 'utf8');
  assert.match(source, /MobileAlertDetail/);
  assert.match(source, /MobileRecordingDetail/);
  assert.match(source, /alert\.evidence\.previewPath/);
  assert.match(source, /recording\.thumbnailPath/);
  assert.match(source, /recording\.relationship\.cameraResourceId/);
  assert.match(source, /cameraId: alert\.camera\.resourceId/);
  assert.match(source, /cameraLabel: alert\.location\.cameraName/);
  assert.match(source, /recordingIntent: recordingIntentFromAlert\(alert\)/);
  assert.doesNotMatch(source, /Record<string, unknown>|\bas any\b|stringField\(/);
});

test('typed navigation carries every owner-defined recording relationship', async () => {
  const source = await readFile(adapterUrl, 'utf8');
  assert.match(source, /recordingId\?: string/);
  assert.match(source, /alertId\?: string/);
  assert.match(source, /cameraResourceId: string/);
  assert.match(source, /from: string/);
  assert.match(source, /to: string/);
  assert.match(source, /'direct' \| 'alert_evidence' \| 'camera_time_window' \| 'none'/);
});

test('optional location and recording fields are omitted instead of fabricated', async () => {
  const source = await readFile(adapterUrl, 'utf8');
  assert.match(source, /alert\.location\.siteName\s*\?/);
  assert.match(source, /siteName\s*\? \[\{ label: 'Site'/);
  assert.doesNotMatch(source, /Unknown site|Selected site|Unknown location/);
});

test('unsupported media actions and developer placeholders are absent from customer screens', async () => {
  const sources = await Promise.all(
    [evidenceScreenUrl, alertDetailUrl, recordingDetailUrl, recordingsScreenUrl].map((url) =>
      readFile(url, 'utf8'),
    ),
  );
  const combined = sources.join('\n');
  assert.doesNotMatch(combined, /Evidence notifications unavailable/);
  assert.doesNotMatch(combined, /Recordings Unavailable|Live View Unavailable/);
  assert.doesNotMatch(combined, /SLA Countdown|Phase 2/);
  assert.doesNotMatch(combined, /REQUEST ACCESS \(UNAVAILABLE\)/);
  assert.match(sources[0], /props\.onOpenRecordings \? \(/);
  assert.match(sources[2], /\{onExport \? \(\s*<ActionButton/);
});
