import { BadRequestException } from '@nestjs/common';
import { AlertsMediaOwnerService } from './media-owner.service';

describe('AlertsMediaOwnerService', () => {
  const oldBucket = process.env.GCS_ALERTS_BUCKET;
  beforeEach(() => { process.env.GCS_ALERTS_BUCKET = 'alerts-bucket'; });
  afterEach(() => { if (oldBucket === undefined) delete process.env.GCS_ALERTS_BUCKET; else process.env.GCS_ALERTS_BUCKET = oldBucket; });

  it('uses the durable owner grant chain rather than issuing an untracked signed PUT', async () => {
    const issued = { uploadGrantId: 'grant-id', uploadUrl: 'https://upload.example/alert', method: 'PUT', expiresAt: 1780000900000 };
    const issue = jest.fn().mockResolvedValue(issued);
    const service = new AlertsMediaOwnerService({ issue } as never);
    const request = { alertId: 'alert-1', kind: 'snapshot' as const, contentType: 'image/png' as const, camera: { id: 'canonical-camera' }, ttlSeconds: 120 };
    await expect(service.createUploadUrl(request, 'kgf-studio')).resolves.toEqual(issued);
    expect(issue).toHaveBeenCalledWith('kgf-studio', request);
  });

  it('rejects ingest buckets outside the Alerts owner allowlist', () => {
    const service = new AlertsMediaOwnerService({} as never);
    expect(() => service.assertIngestAllowed({ snapshot: { bucket: 'foreign-bucket', objectKey: 'key' } } as never)).toThrow(BadRequestException);
  });

  it('accepts a grant-only provider reference without inventing a GCS bucket', () => {
    const service = new AlertsMediaOwnerService({} as never);
    expect(() => service.assertIngestAllowed({ snapshot: { uploadGrantId: 'owner-grant' } } as never)).not.toThrow();
  });
  it('returns only the committed snapshot reference in its actual tenant, camera and Alert namespace', () => {
    const uploads={issue:jest.fn()},service=new AlertsMediaOwnerService(uploads as never);
    const scope={tenantId:'tenant',registryId:'camera'},key='tenants/tenant/alerts/event/snapshot.jpg';
    const alert={id:'event',tenantId:'tenant',cameraId:'camera',snapshotBucket:'alerts-bucket',snapshotObjectKey:key};
    expect(service.retainedSnapshotObjectKey(alert,scope)).toBe(key);
    for(const change of [{tenantId:'other'},{cameraId:'other'},{id:'other'},{snapshotBucket:'foreign-bucket'},
      {snapshotObjectKey:undefined},{snapshotObjectKey:'https://media.example/image.jpg'},
      {snapshotObjectKey:'tenants/tenant/alerts/event/../other.jpg'},
      {snapshotObjectKey:'tenants/tenant/alerts/event/%2e%2e/other.jpg'},
      {snapshotObjectKey:'tenants/tenant/alerts/event/'+ 'x'.repeat(241)}])
      expect(service.retainedSnapshotObjectKey({...alert,...change},scope)).toBeUndefined();
    const noKey={...alert,snapshotObjectKey:undefined,snapshotUrl:'https://media.example/image.jpg'};
    expect(service.retainedSnapshotObjectKey(noKey,scope)).toBeUndefined();
    expect(uploads.issue).not.toHaveBeenCalled();
  });
});
