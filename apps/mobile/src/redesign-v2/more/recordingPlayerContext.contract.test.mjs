import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { projectRecordingPlayerContext } = loadServiceModule('../redesign-v2/more/recordingPlayerContext.ts');
const plain = (value) => JSON.parse(JSON.stringify(value));
const now = new Date('2026-07-28T12:00:00Z');
const formatting = { locale: 'en-GB', timeZone: 'UTC' };
const detail = { recording: { id: 'recording-1', cameraId: 'camera-1', cameraName: 'Loading Bay', startedAt: '2026-07-27T10:00:00Z', endedAt: '2026-07-27T10:05:05Z' } };

test('recording context uses the authenticated detail name and supported start/end timestamps', () => {
  assert.deepEqual(plain(projectRecordingPlayerContext(detail, 'recording-1', undefined, now, formatting)), {
    cameraName: 'Loading Bay', momentLabel: 'Started Yesterday \u00b7 10:00 \u00b7 Ended Yesterday \u00b7 10:05',
  });
});

test('camera name falls back only to the current scoped name catalog and never to an identifier', () => {
  const names = { camera: new Map([['camera-1', 'West gate']]), site: new Map(), zone: new Map() };
  assert.deepEqual(plain(projectRecordingPlayerContext({ recording: { id: 'recording-1', cameraId: 'camera-1' } }, 'recording-1', names)), { cameraName: 'West gate' });
  assert.equal(projectRecordingPlayerContext({ recording: { id: 'recording-1', cameraId: 'camera-secret' } }, 'recording-1', names), null);
});

test('wrong recording identity and unsupported or malformed timestamps never fabricate context', () => {
  assert.equal(projectRecordingPlayerContext(detail, 'recording-other'), null);
  assert.equal(projectRecordingPlayerContext({ recording: { cameraName: 'Wrong identity' } }, 'recording-1'), null);
  for (const startedAt of ['2026', 'invalid', '2026-02-30T10:00:00Z']) {
    assert.equal(projectRecordingPlayerContext({ recording: { id: 'recording-1', startedAt, createdAt: '2026-07-27T10:00:00Z' } }, 'recording-1'), null);
  }
});

test('an invalid end cannot imply a backwards recording range and prior-year dates remain distinct', () => {
  const value = projectRecordingPlayerContext({ recording: { id: 'recording-1', startedAt: '2025-07-27T10:00:00.000Z', endedAt: '2025-07-26T09:00:00Z' } }, 'recording-1', undefined, now, formatting);
  assert.equal(value.momentLabel, 'Started 27 Jul 2025 \u00b7 10:00');
});
