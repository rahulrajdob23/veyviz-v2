import { AlertMediaUploadGrantService } from './alert-media-upload-grant.service';
import { AlertMediaUploadGrantSchema } from './alert-media-upload-grant.model';
import { AlertIngestBodySchema } from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';
import { alertMediaUploadRequestSchema } from '@veyviz/contracts';

const md5 = 'kAFQmDzST7DWlj99KOF/cg==';
function authority() {
  const service = new AlertMediaUploadGrantService({} as never, {} as never, {} as never, {} as never);
  const rpc = jest.fn(async (_owner: string, command: string, _payload?: unknown) => command === 'cameras.list'
    ? { data: [{ id: 'camera-a', tenantId: 'tenant-a', siteId: 'site-a' }] }
    : command === 'sites.list' ? { data: [{ id: 'site-a', tenantId: 'tenant-a', status: 'active' }] }
      : { allowed: true, state: 'ACTIVE', authorizedUntil: Date.now() + 15000 });
  Reflect.set(service, 'rpc', rpc);
  return { service, rpc };
}

describe('Alerts upload authority and immutable native facts', () => {
  it('requires exact current canonical camera, active site and tenant owner admission', async () => {
    const { service, rpc } = authority();
    await expect(service.currentScope('tenant-a', 'camera-a', 'site-a')).resolves.toEqual({ cameraId: 'camera-a', siteId: 'site-a' });
    expect(rpc.mock.calls[2]).toEqual(['tenancy', 'tenancy.tenant.recording_write_authorize', { tenantId: 'platform', targetTenantId: 'tenant-a' }]);
  });

  it.each([
    ['foreign tenant', { id: 'camera-a', tenantId: 'tenant-b', siteId: 'site-a' }],
    ['legacy camera alias', { id: 'other-camera', tenantId: 'tenant-a', siteId: 'site-a' }],
    ['archived site', { id: 'camera-a', tenantId: 'tenant-a', siteId: 'site-a', siteArchived: true }],
    ['denied camera', { id: 'camera-a', tenantId: 'tenant-a', siteId: 'site-a', permitted: false }],
  ])('denies %s before issuing a capability', async (_label, camera) => {
    const { service, rpc } = authority();
    rpc.mockResolvedValueOnce({ data: [camera] } as never);
    await expect(service.currentScope('tenant-a', 'camera-a')).rejects.toThrow('binding denied');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { allowed: false, state: 'ACTIVE', authorizedUntil: Date.now() + 15000 },
    { allowed: true, state: 'DELETING', authorizedUntil: Date.now() + 15000 },
    { allowed: true, state: 'ACTIVE', authorizedUntil: 1 },
    { allowed: true, state: 'ACTIVE', authorizedUntil: Date.now() + 600000 },
    { allowed: true, state: 'ACTIVE', authorizedUntil: new Date(Date.now() + 15000).toISOString() },
  ])('fails closed for malformed, expired or non-ACTIVE lifecycle authority %p', async lifecycle => {
    const { service, rpc } = authority();
    const normal = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (owner, command) => command.startsWith('tenancy.') ? lifecycle as never : normal(owner, command));
    await expect(service.currentScope('tenant-a', 'camera-a')).rejects.toThrow('not active');
  });

  function verifier() {
    const createdAt = new Date(Date.now() - 1000), expiresAt = new Date(Date.now() + 120000);
    const grant = { id: 'grant-a', tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', alertId: 'alert-a', kind: 'snapshot', purpose: 'alert-snapshot',
      object: { owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'camera-a', objectKey: 'tenants/tenant-a/alerts/alert-a/grant-a/snapshot.jpg' },
      status: 'reserved', mode: 'verified', createOnly: true, sizeBytes: 3, contentType: 'image/jpeg', md5Base64: md5, createdAt, expiresAt };
    const findOne = jest.fn(() => ({ lean: () => ({ exec: async () => grant }) }));
    const inspectStoredObjectUpload = jest.fn(async (_reference: unknown) => ({ sizeBytes: 3, contentType: 'image/jpeg', md5Base64: md5, version: 'native-version-a', timeCreated: createdAt.toISOString() }));
    const service = new AlertMediaUploadGrantService({ findOne } as never, {} as never, { inspectStoredObjectUpload } as never, {} as never);
    jest.spyOn(service, 'currentScope').mockResolvedValue({ cameraId: 'camera-a', siteId: 'site-a' });
    const verify = (pointer = { uploadGrantId: 'grant-a' }) => service.verify('tenant-a', 'alert-a', 'camera-a', 'site-a', 'snapshot', pointer, [123, 'intrusion']);
    return { service, grant, verify, findOne, inspectStoredObjectUpload };
  }

  it('pins the uploaded native object version and actual facts rather than caller locators', async () => {
    const { verify, findOne, inspectStoredObjectUpload } = verifier();
    await expect(verify()).resolves.toMatchObject({ reference: { owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1', version: 'native-version-a' }, sizeBytes: 3 });
    expect(findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'grant-a' });
    expect(inspectStoredObjectUpload).toHaveBeenCalledTimes(1);
  });

  it.each([
    { sizeBytes: 4 }, { contentType: 'text/html' }, { md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==' },
    { version: '' }, { timeCreated: new Date(0).toISOString() },
  ])('rejects actual provider facts that differ from the owner reservation %p', async facts => {
    const { verify, inspectStoredObjectUpload } = verifier();
    inspectStoredObjectUpload.mockResolvedValueOnce({ sizeBytes: 3, contentType: 'image/jpeg', md5Base64: md5, version: 'native-version-a', timeCreated: new Date().toISOString(), ...facts });
    await expect(verify()).rejects.toThrow('native upload differs');
  });

  it('does not probe the provider for a different capture, purpose or owner', async () => {
    const { verify, grant, inspectStoredObjectUpload } = verifier();
    grant.alertId = 'different-alert';
    await expect(verify()).rejects.toThrow('grant unavailable');
    expect(inspectStoredObjectUpload).not.toHaveBeenCalled();
  });

  it('pins already consumed replay to its original native version and event', async () => {
    const { verify, grant, inspectStoredObjectUpload } = verifier();
    const first = await verify();
    Object.assign(grant, { status: 'consumed', objectVersion: first.reference.version, captureFingerprint: first.fingerprint });
    await expect(verify()).resolves.toMatchObject({ fingerprint: first.fingerprint });
    expect(inspectStoredObjectUpload.mock.calls[1][0]).toMatchObject({ version: 'native-version-a' });
    await expect(verifier().service.consume(first, undefined as never)).rejects.toThrow('transaction required');
    Object.assign(grant, { captureFingerprint: 'changed' });
    await expect(verify()).rejects.toThrow('already consumed');
  });

  it('never TTL erases unresolved provider bindings', () => {
    expect(AlertMediaUploadGrantSchema.indexes().every(([, options]) => options.expireAfterSeconds === undefined)).toBe(true);
    expect(AlertMediaUploadGrantSchema.indexes()).toContainEqual([{ tenantId: 1, id: 1 }, expect.objectContaining({ unique: true })]);
  });

  it('accepts additive owner grant pointers and the original raw GCS consumer shape', () => {
    const body = { alertId: 'alert-a', type: 'intrusion', timestamp: 123, camera: { id: 'camera-a' }, floor: { id: 'floor-a' }, zone: { id: 'zone-a' } };
    expect(AlertIngestBodySchema.safeParse({ ...body, snapshot: { uploadGrantId: 'cfde6594-a9e6-4fe8-b9b0-5264ec506c79' } }).success).toBe(true);
    expect(AlertIngestBodySchema.safeParse({ ...body, snapshot: { bucket: 'original', objectKey: 'original-key' } }).success).toBe(true);
    expect(AlertIngestBodySchema.safeParse({ ...body, snapshot: { publicUrl: 'https://foreign.invalid/snapshot.jpg' } }).success).toBe(false);
    expect(AlertIngestBodySchema.safeParse({ ...body, snapshot: { bucket: 'original', objectKey: 'original-key', storedObject: { provider: 's3' } } }).success).toBe(false);
  });

  it('keeps provider selection server-owned and rejects partially specified native facts', () => {
    const request = { alertId: 'alert-a', kind: 'snapshot', camera: { id: 'camera-a' }, contentType: 'image/jpeg' };
    expect(alertMediaUploadRequestSchema.safeParse({ ...request, bindingId: 'caller-selected' }).success).toBe(false);
    expect(alertMediaUploadRequestSchema.safeParse({ ...request, sizeBytes: 3 }).success).toBe(false);
    expect(alertMediaUploadRequestSchema.safeParse({ ...request, sizeBytes: 3, md5Base64: md5 }).success).toBe(true);
  });
});
