import test from 'node:test';
import assert from 'node:assert/strict';
import { RecordingUploadRequestSchema, RecordingUploadMediaSchema, RecordingLegacyUploadMediaSchema, RecordingIngestUploadMediaSchema, RecordingUploadGrantReplySchema } from '../dist/recording-upload-grant.js';

const id = '00000000-0000-4000-8000-000000000001';
const md5 = 'AAAAAAAAAAAAAAAAAAAAAA==';
const request = { recordingId: 'recording', camera: { id: 'canonical-camera' }, sizeBytes: 42, md5Base64: md5 };

test('native upload facts are a strict bounded pair; existing GCS request shape remains explicit compatibility', () => {
  assert.equal(RecordingUploadRequestSchema.parse(request).contentType, 'video/mp4');
  assert.equal(RecordingUploadRequestSchema.safeParse({ recordingId: 'recording', camera: request.camera }).success, true);
  for (const patch of [{ md5Base64: undefined }, { sizeBytes: undefined }, { sizeBytes: 0 }, { sizeBytes: 536870913 }, { sizeBytes: 1.1 },
    { md5Base64: 'not-a-native-md5' }, { md5Base64: 'AAAAAAAAAAAAAAAAAAAAAB==' }, { ttlSeconds: 59 }, { ttlSeconds: 901 }, { contentType: 'video/webm' }]) {
    assert.equal(RecordingUploadRequestSchema.safeParse({ ...request, ...patch }).success, false);
  }
  assert.equal(RecordingUploadRequestSchema.safeParse({ ...request, sizeBytes: 536870912, ttlSeconds: 900 }).success, true);
});

test('an upload requester cannot select tenant, provider binding, object version or arbitrary storage path', () => {
  for (const patch of [{ tenantId: 'other' }, { bindingId: 'other' }, { bindingRevision: 'old' }, { bucket: 'attacker' },
    { objectKey: '../outside' }, { provider: 's3' }, { version: '17' }, { uploadUrl: 'https://attacker.invalid' }]) {
    assert.equal(RecordingUploadRequestSchema.safeParse({ ...request, ...patch }).success, false);
  }
  assert.equal(RecordingUploadRequestSchema.safeParse({ ...request, camera: { ...request.camera, tenantId: 'other' } }).success, false);
});

test('modern ingest requires a grant UUID and legacy ingest requires the complete owner-correlated tuple', () => {
  assert.deepEqual(RecordingUploadMediaSchema.parse({ uploadGrantId: id }), { uploadGrantId: id });
  assert.equal(RecordingUploadMediaSchema.safeParse({ uploadGrantId: 'reusable' }).success, false);
  assert.equal(RecordingUploadMediaSchema.safeParse({ uploadGrantId: id, bucket: 'bucket' }).success, false);
  const legacy = { bucket: 'bucket', objectKey: 'tenants/tenant/recordings/camera/clip.mp4', durationSeconds: 5 };
  assert.deepEqual(RecordingLegacyUploadMediaSchema.parse(legacy), legacy);
  assert.deepEqual(RecordingIngestUploadMediaSchema.parse(legacy), legacy);
  assert.equal(RecordingIngestUploadMediaSchema.safeParse({ objectKey: legacy.objectKey }).success, false);
  for (const patch of [{ bindingId: 'other' }, { version: '17' }, { md5Base64: md5 }, { durationSeconds: 86401 }, { sizeBytes: 536870913 }]) {
    assert.equal(RecordingIngestUploadMediaSchema.safeParse({ uploadGrantId: id, ...patch }).success, false);
  }
});

test('signed-upload replies preserve explicit PUT headers and ingest identity without publishing provider credentials', () => {
  const reply = { uploadGrantId: id, uploadUrl: 'https://upload.invalid/opaque', method: 'PUT', expiresAt: 1800000000000,
    expiresInSeconds: 300, headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, recordingMedia: { uploadGrantId: id } };
  assert.deepEqual(RecordingUploadGrantReplySchema.parse(reply), reply);
  assert.equal(RecordingUploadGrantReplySchema.safeParse({ ...reply, method: 'POST' }).success, false);
  assert.equal(RecordingUploadGrantReplySchema.safeParse({ ...reply, secretAccessKey: 'never' }).success, false);
});
