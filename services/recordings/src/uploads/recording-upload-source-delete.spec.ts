import { RecordingUploadGrantService, recordingNativeGrantBindingHash } from './recording-upload-grant.service';
import type { RecordingUploadGrantEntity } from './recording-upload-grant.model';
import type { StoredRecordingObject } from '../storage/object-storage';

const now = 1800000000000;
function fixture(provider: 'gcs' | 's3' = 's3') {
  const id = '00000000-0000-4000-8000-000000000001';
  const object: StoredRecordingObject = { tenantId: 'tenant', cameraId: 'camera', provider, bindingId: 'binding', bindingRevision: 'r1',
    objectKey: `tenants/tenant/recordings/camera/recording/${id}/clip.mp4` };
  const row: RecordingUploadGrantEntity = { id, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', purpose: 'recording-capture',
    object, createOnly: true, mode: 'verified', sizeBytes: 42, contentType: 'video/mp4', md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==',
    createdAt: new Date(now - 10000), expiresAt: new Date(now + 60000), status: 'consumed', objectVersion: '17',
    consumedAt: new Date(now - 1000), captureFingerprint: 'captured', nativeWriteSettledAt: new Date(now - 2000) };
  const bindingHash = recordingNativeGrantBindingHash(row), protocol = provider === 'gcs' ? 'gcs-resumable-v1' as const : 's3-multipart-single-v1' as const;
  const descriptor = { version: 1 as const, protocol, bindingHash, sessionHash: `sha256:${'1'.repeat(64)}`, targetHash: `sha256:${'2'.repeat(64)}`,
    nonce: '00000000-0000-4000-8000-000000000002', ...(provider === 's3' ? { uploadId: 'native-private-upload-id' } : {}) };
  row.nativeSession = { state: 'settled', protocol, bindingHash, descriptor };
  row.nativeCompletion = { nativeWriteSettled: true, protocol, bindingHash, sessionHash: descriptor.sessionHash,
    sizeBytes: row.sizeBytes!, contentType: 'video/mp4', md5Base64: row.md5Base64!, version: '17', timeCreated: new Date(now - 3000).toISOString() };
  let found: RecordingUploadGrantEntity | null = row;
  const grants = { findOne: jest.fn(() => ({ lean: () => ({ exec: async () => found }) })) };
  const storage = { deleteStoredObject: jest.fn(), readStoredObjectMetadata: jest.fn() };
  const writes = { hasOutstandingUploadCapability: jest.fn(async () => true) };
  const service = new RecordingUploadGrantService(grants as never, storage as never, writes as never, {} as never);
  const scope = { tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: { ...object, version: '17' } };
  return { row, grants, storage, writes, service, scope, absent: () => { found = null; } };
}

describe('source deletion accepts only exact consumed terminal native upload receipts', () => {
  it.each(['gcs', 's3'] as const)('allows settled single-use %s source before URL expiry despite unrelated live site capabilities', async provider => {
    const f = fixture(provider);
    await expect(f.service.assertSourceDeleteAllowed(f.scope, now)).resolves.toBeUndefined();
    expect(f.grants.findOne).toHaveBeenCalledWith({ tenantId: 'tenant', 'object.objectKey': f.scope.reference.objectKey });
    expect(f.writes.hasOutstandingUploadCapability).not.toHaveBeenCalled();
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.storage.readStoredObjectMetadata).not.toHaveBeenCalled();
  });

  it.each([
    ['missing receipt', (row: RecordingUploadGrantEntity) => { row.nativeCompletion = undefined; }],
    ['issued session', (row: RecordingUploadGrantEntity) => { row.nativeSession!.state = 'issued'; }],
    ['missing clock', (row: RecordingUploadGrantEntity) => { row.nativeWriteSettledAt = undefined; }],
    ['future clock', (row: RecordingUploadGrantEntity) => { row.nativeWriteSettledAt = new Date(now + 1); }],
    ['wrong binding', (row: RecordingUploadGrantEntity) => { row.nativeSession!.bindingHash = `sha256:${'9'.repeat(64)}`; }],
    ['wrong session', (row: RecordingUploadGrantEntity) => { row.nativeCompletion!.sessionHash = `sha256:${'9'.repeat(64)}`; }],
    ['wrong version', (row: RecordingUploadGrantEntity) => { row.nativeCompletion!.version = '18'; }],
    ['wrong native provider protocol', (row: RecordingUploadGrantEntity) => { row.nativeSession!.protocol = 'gcs-resumable-v1'; row.nativeSession!.descriptor!.protocol = 'gcs-resumable-v1'; delete row.nativeSession!.descriptor!.uploadId; row.nativeCompletion!.protocol = 'gcs-resumable-v1'; }],
    ['wrong bytes', (row: RecordingUploadGrantEntity) => { row.nativeCompletion!.sizeBytes = 43; }],
    ['wrong hash', (row: RecordingUploadGrantEntity) => { row.nativeCompletion!.md5Base64 = 'BBBBBBBBBBBBBBBBBBBBBA=='; }],
    ['legacy PUT', (row: RecordingUploadGrantEntity) => { row.mode = 'legacy-gcs'; }],
    ['unconsumed', (row: RecordingUploadGrantEntity) => { row.status = 'reserved'; }],
    ['pending cleanup', (row: RecordingUploadGrantEntity) => { row.status = 'cleanup_pending'; }],
  ] as const)('keeps %s pending with no destructive provider call', async (_name, mutate) => {
    const f = fixture(); mutate(f.row);
    await expect(f.service.assertSourceDeleteAllowed(f.scope, now)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
  });

  it.each([{ tenantId: 'other' }, { cameraId: 'other' }, { recordingId: 'other' }, { siteId: 'other' },
    { reference: { ...fixture().scope.reference, bindingRevision: 'r2' } }, { reference: { ...fixture().scope.reference, version: '18' } },
    { reference: { ...fixture().scope.reference, owner: 'alerts' as const } },
    { reference: { ...fixture().scope.reference, purpose: 'recording-export' as const, exportJobId: 'export' } }])('rejects substituted scope %p even with a valid native receipt', async change => {
    const f = fixture();
    await expect(f.service.assertSourceDeleteAllowed({ ...f.scope, ...change }, now)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_BINDING_CHANGED' });
  });

  it('rejects a valid receipt that is not for the unique owner grant key', async () => {
    const f = fixture(); f.row.object.objectKey = 'tenants/tenant/recordings/camera/recording/reused.mp4';
    f.scope.reference.objectKey = f.row.object.objectKey;
    const changed = recordingNativeGrantBindingHash(f.row);
    f.row.nativeSession!.bindingHash = changed; f.row.nativeSession!.descriptor!.bindingHash = changed; f.row.nativeCompletion!.bindingHash = changed;
    await expect(f.service.assertSourceDeleteAllowed(f.scope, now)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_BINDING_CHANGED' });
  });

  it('retains the legacy positive path only when no matching grant or outstanding capability exists', async () => {
    const f = fixture(); f.absent(); f.writes.hasOutstandingUploadCapability.mockResolvedValue(false);
    await expect(f.service.assertSourceDeleteAllowed(f.scope, now)).resolves.toBeUndefined();
    f.writes.hasOutstandingUploadCapability.mockResolvedValue(true);
    await expect(f.service.assertSourceDeleteAllowed(f.scope, now)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
  });
});
