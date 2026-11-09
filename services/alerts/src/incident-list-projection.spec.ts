import { Types } from 'mongoose';
import {
  incidentListEvent,
  incidentListPayload,
} from './incident-list-projection';
import type { AlertEntity } from './models/alert.model';

it.each([{ testReplay: true }, { testContext: { kind: 'replay' } }, { title: 'TEST REPLAY — legacy recording' }])('retains positive replay provenance in reduced list payload %j', (payload) => {
  expect(incidentListPayload(payload, 'ai_rule_restricted_presence').testReplay).toBe(true);
  expect(incidentListPayload({ title: 'Normal validation camera' }, 'ai_rule_restricted_presence').testReplay).toBeUndefined();
});

it('keeps list summary, exports and provenance without opaque event data', () => {
  const payload = {
    message: JSON.stringify({ payload: { summary: 'Nested rule summary' } }),
    observations: Array(1000).fill({ tracking: 'large raw event' }),
    sourceSystem: 'worker',
    messageId: 'message-a',
    lifecycleStage: 'observe',
    aiRule: {
      ruleId: 'rule-a',
      criteriaSummary: 'queue above four',
      thresholdType: 'ai_rule_queue_threshold',
      metrics: {
        queueDepth: 5,
        subjectCount: 5,
        rawTracks: Array(1000).fill('track'),
      },
      thresholds: {
        queueDepthThreshold: 4,
        internalCalibration: { data: 'opaque' },
      },
    },
  };
  const summary = incidentListPayload(payload, 'ai_rule_queue_threshold');
  expect(summary).toEqual({
    summary: 'Nested rule summary',
    sourceSystem: 'worker',
    messageId: 'message-a',
    lifecycleStage: 'observe',
    aiRule: {
      ruleId: 'rule-a',
      criteriaSummary: 'queue above four',
      thresholdType: 'ai_rule_queue_threshold',
      metrics: { queueDepth: 5, subjectCount: 5 },
      thresholds: { queueDepthThreshold: 4 },
    },
  });
  expect(Buffer.byteLength(JSON.stringify(summary))).toBeLessThan(400);
  expect(payload.observations).toHaveLength(1000);
});

it('retains the Mongo identity needed for timestamp ties and existing media authorization', () => {
  const alert = {
    _id: new Types.ObjectId('000000000000000000000002'),
    tenantId: 'tenant-a',
    ts: 100,
    type: 'test',
    snapshotBucket: 'evidence',
    snapshotObjectKey: 'tenants/tenant-a/a.jpg',
    watchlistPersonId: 'person-a',
    alertTags: ['tag-a'],
    payload: {},
  } as unknown as AlertEntity & { _id: Types.ObjectId };
  expect(incidentListEvent(alert, 'vendor-a', {})).toMatchObject({
    id: 'vendor-a',
    mongoId: '000000000000000000000002',
    tenantId: 'tenant-a',
    ts: 100,
    snapshotBucket: 'evidence',
    snapshotObjectKey: 'tenants/tenant-a/a.jpg',
    watchlistPersonId: 'person-a',
    alertTags: ['tag-a'],
  });
  expect(
    incidentListEvent({ ...alert, _id: undefined }, 'vendor-a', {}),
  ).toBeUndefined();
  expect(
    incidentListEvent(alert, 'vendor-a', {
      snapshotBucket: 'ignored-fallback',
      alertRecordingBucket: 'evidence',
      alertRecordingObjectKey: 'tenants/tenant-a/a.mp4',
    }),
  ).toMatchObject({
    snapshotBucket: 'evidence',
    alertRecordingBucket: 'evidence',
    alertRecordingObjectKey: 'tenants/tenant-a/a.mp4',
  });
});

it('retains canonical camera and versioned provider facts internally without importing capability fields', () => {
  const reference = { owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r2', tenantId: 'tenant-a', cameraId: 'camera-a',
    objectKey: 'tenants/tenant-a/alerts/event-a/grant-a/snapshot.jpg', version: 'version-a', nativeSession: { uploadId: 'private' }, sourceUrl: 'https://private.invalid' };
  const event = incidentListEvent({ _id: new Types.ObjectId(), id: 'event-a', tenantId: 'tenant-a', cameraId: 'camera-a', ts: 123, type: 'intrusion',
    snapshotStoredObject: reference, snapshotUploadGrantId: 'grant-a', snapshotContentType: 'image/jpeg', snapshotSizeBytes: 3 } as unknown as AlertEntity & { _id: Types.ObjectId }, 'event-a', {
      snapshotStoredObject: { provider: 'caller-value' }, snapshotSizeBytes: 999,
    });
  expect(event).toMatchObject({ cameraId: 'camera-a', snapshotStoredObject: { owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r2', version: 'version-a' },
    snapshotUploadGrantId: 'grant-a', snapshotContentType: 'image/jpeg', snapshotSizeBytes: 3 });
  expect(event?.snapshotStoredObject).not.toHaveProperty('nativeSession');
  expect(event?.snapshotStoredObject).not.toHaveProperty('sourceUrl');
});
