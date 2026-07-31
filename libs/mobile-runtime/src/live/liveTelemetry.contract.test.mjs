import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const telemetry = fs.readFileSync(path.join(root, 'live', 'liveTelemetry.ts'), 'utf8');
const trace = fs.readFileSync(path.join(root, 'mobileLiveLifecycleTrace.ts'), 'utf8');
const whep = fs.readFileSync(path.join(root, 'mobileWhepSessionRuntime.ts'), 'utf8');
const pool = fs.readFileSync(path.join(root, 'nativeLiveGridPlaybackPool.ts'), 'utf8');
const adapter = fs.readFileSync(path.join(root, 'mobileReactNativeWebRtcAdapter.ts'), 'utf8');

test('declares every required Live lifecycle event', () => {
  for (const event of [
    'activity_on_pause',
    'activity_on_resume',
    'appstate_background',
    'appstate_active',
    'live_shutdown_started',
    'live_shutdown_completed',
    'visible_camera_set_computed',
    'stream_descriptor_requested',
    'stream_descriptor_received',
    'whep_started',
    'whep_answer_received',
    'remote_track_received',
    'first_frame_rendered',
    'preview_stopped',
    'recovery_started',
    'recovery_succeeded',
    'recovery_failed',
  ])
    assert.match(telemetry, new RegExp(`['"]${event}['"]`));
});

test('records the required safe correlation fields', () => {
  for (const field of [
    'lifecycleGeneration',
    'cameraResourceId',
    'cameraId',
    'agentId',
    'surface',
    'attemptId',
    'reason',
  ])
    assert.match(telemetry, new RegExp(`\\b${field}\\b`));
  assert.match(trace, /monotonicTimestampMs/);
  assert.doesNotMatch(telemetry, /streamToken|accessToken|authorization|sdp|whepEndpoint/i);
});

test('instruments descriptor, WHEP, rendered frame, stop, and recovery boundaries', () => {
  for (const event of [
    'whep_started',
    'whep_answer_received',
    'remote_track_received',
    'first_frame_rendered',
  ])
    assert.match(whep, new RegExp(`['"]${event}['"]`));
  for (const event of [
    'stream_descriptor_requested',
    'stream_descriptor_received',
    'preview_stopped',
    'recovery_started',
    'recovery_succeeded',
    'recovery_failed',
  ])
    assert.match(pool, new RegExp(`['"]${event}['"]`));
});

test('treats a disconnected native peer as a recovery signal', () => {
  assert.match(adapter, /states\.includes\('disconnected'\)/);
  assert.match(whep, /peer_disconnected/);
});

test('the WHEP answer candidate summary reaches the onTelemetry hook', () => {
  assert.match(
    whep,
    /onTelemetry\?\.\('whep_answer_received',\s*summarizeIceCandidates\(answer\)\)/,
  );
  assert.match(
    whep,
    /onTelemetry\?:\s*\(event: MobileWhepTelemetryEvent, detail\?: string\) => void/,
  );
});
