import { parseRecordingStorageBindings, resolveRecordingStorageBinding, type StoredRecordingObject } from './object-storage';

const reference: StoredRecordingObject = { tenantId: 'tenant-a', cameraId: 'camera-a', objectKey: 'tenants/tenant-a/recordings/camera-a/rec-1/clip.mp4' };

it('requires an owner-issued export purpose and exact job prefix without weakening camera source scope', () => {
  const bindings = parseRecordingStorageBindings(JSON.stringify([{ id: 'aws', revision: 'r1', provider: 's3', tenantId: 'tenant-a', cameraIds: ['camera-a'], bucketName: 'private-recordings', region: 'ap-south-1' }]));
  const output = { ...reference, provider: 's3' as const, bindingId: 'aws', bindingRevision: 'r1', objectKey: 'tenants/tenant-a/recordings/exports/job-a/output.mp4', purpose: 'recording-export' as const, exportJobId: 'job-a' };
  expect(resolveRecordingStorageBinding(output, bindings)).toMatchObject({ id: 'aws' });
  for (const patch of [{ purpose: undefined }, { exportJobId: 'job-b' }, { owner: 'alerts' as const }, { cameraId: 'camera-b' }]) expect(() => resolveRecordingStorageBinding({ ...output, ...patch }, bindings)).toThrow();
});

it('keeps missing-provider legacy objects on their recorded GCS bucket with no new default', () => {
  const binding = parseRecordingStorageBindings(JSON.stringify([{ id: 'current', revision: 'r1', provider: 'ssd', tenantId: 'tenant-a', rootPath: '/approved', volumeId: 'volume' }]));
  expect(resolveRecordingStorageBinding({ ...reference, bucketName: 'old-recordings' }, binding)).toEqual({ provider: 'gcs', bucketName: 'old-recordings' });
});

it('retains old binding revisions and resolves an exact tenant/camera/provider/revision', () => {
  const bindings = parseRecordingStorageBindings(JSON.stringify([
    { id: 'recordings', revision: 'r1', provider: 'gcs', tenantId: 'tenant-a', cameraIds: ['camera-a'], bucketName: 'old-recordings' },
    { id: 'recordings', revision: 'r2', provider: 'ssd', tenantId: 'tenant-a', cameraIds: ['camera-a'], rootPath: '/approved', volumeId: 'volume' },
  ]));
  expect(resolveRecordingStorageBinding({ ...reference, provider: 'gcs', bindingId: 'recordings', bindingRevision: 'r1' }, bindings)).toMatchObject({ bucketName: 'old-recordings', revision: 'r1' });
  expect(resolveRecordingStorageBinding({ ...reference, provider: 'ssd', bindingId: 'recordings', bindingRevision: 'r2' }, bindings)).toMatchObject({ provider: 'ssd', revision: 'r2' });
  for (const patch of [{ tenantId: 'tenant-b', objectKey: 'tenants/tenant-b/recordings/camera-a/clip.mp4' }, { cameraId: 'camera-b', objectKey: 'tenants/tenant-a/recordings/camera-b/clip.mp4' }, { provider: 'nas' }, { bindingRevision: 'missing' }, { bucketName: 'request-chosen-bucket' }]) {
    expect(() => resolveRecordingStorageBinding({ ...reference, provider: 'gcs', bindingId: 'recordings', bindingRevision: 'r1', ...patch } as StoredRecordingObject, bindings)).toThrow('STORAGE_BINDING_UNAVAILABLE');
  }
});

it.each(['../clip.mp4', 'tenants/tenant-b/clip.mp4', 'tenants/tenant-a/../private', 'tenants/tenant-a//clip', 'tenants/tenant-a/clip\\private', 'tenants/tenant-a/clip\0.mp4'])('rejects unbound or escaping keys: %p', objectKey => {
  expect(() => resolveRecordingStorageBinding({ ...reference, bucketName: 'old-recordings', objectKey }, [])).toThrow('STORAGE_BINDING_INVALID');
});

it('rejects duplicate identities, unknown providers and credentials in public binding configuration', () => {
  const row = { id: 'binding', revision: 'r1', provider: 'gcs', tenantId: 'tenant-a', bucketName: 'recordings' };
  for (const input of [[row, row], [{ ...row, provider: 'ftp' }], [{ ...row, accessKey: 'never-accepted' }], [{ ...row, cameraIds: [] }], [{ ...row, rootPath: '/mixed-provider' }]]) {
    expect(() => parseRecordingStorageBindings(JSON.stringify(input))).toThrow('STORAGE_BINDING_INVALID');
  }
  expect(() => parseRecordingStorageBindings('{')).toThrow('STORAGE_BINDING_INVALID');
});

it('keeps AWS/B2 configurations distinct and accepts only private credential environment references', () => {
  const aws = { id: 'aws', revision: 'r1', provider: 's3', tenantId: 'tenant-a', bucketName: 'recordings', region: 'ap-south-1' };
  const b2 = { id: 'backblaze', revision: 'r1', provider: 'b2', tenantId: 'tenant-a', bucketName: 'recordings', region: 'us-west-004', endpoint: 'https://s3.us-west-004.backblazeb2.com', accessKeyIdEnv: 'B2_KEY_ID', secretAccessKeyEnv: 'B2_APPLICATION_KEY' };
  expect(parseRecordingStorageBindings(JSON.stringify([aws, b2]))).toHaveLength(2);
  for (const input of [{ ...b2, endpoint: 'http://s3.us-west-004.backblazeb2.com' }, { ...b2, endpoint: 'https://user:password@s3.us-west-004.backblazeb2.com' }, { ...b2, endpoint: 'https://different-provider.invalid' }, { ...b2, secretAccessKeyEnv: undefined }, { ...aws, accessKeyIdEnv: 'raw-secret-value', secretAccessKeyEnv: 'SECRET' }]) {
    expect(() => parseRecordingStorageBindings(JSON.stringify([input]))).toThrow('STORAGE_BINDING_INVALID');
  }
});
