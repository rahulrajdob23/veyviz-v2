import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RecordingsMediaOwnerService } from './media-owner.service';
import { of } from 'rxjs';

const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldBucket = process.env.GCS_RECORDINGS_BUCKET;
const request = { recordingId: 'recording-a', camera: { id: 'resource-a' }, contentType: 'video/mp4' as const, sizeBytes: 12, md5Base64: '1B2M2Y8AsgTpgAmY7PhCfg==' };
const ingest = { recordingId: 'recording-a', camera: { id: 'resource-a' }, site: { id: 'site-a' }, floor: { id: 'floor-a' }, zone: { id: 'zone-a' }, time: { start: 1, end: 2 }, media: { uploadGrantId: '00000000-0000-4000-8000-000000000001' } };
function fixture() {
  const topology = { send: jest.fn(({ cmd }) => of(cmd === 'cameras.list'
    ? { data: [{ tenantId: 'tenant-a', id: 'resource-a', cameraId: 'local-a', siteId: 'site-a' }], meta: { page: 1, limit: 2 } }
    : { data: [{ tenantId: 'tenant-a', id: 'site-a', status: 'active' }] })) };
  const grants = { issue: jest.fn().mockResolvedValue({ uploadGrantId: ingest.media.uploadGrantId }), verify: jest.fn().mockResolvedValue({ verified: true }), consume: jest.fn() };
  return { service: new RecordingsMediaOwnerService({} as never, topology as never, {} as never, grants as never), topology, grants };
}
beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'owner-test'; process.env.GCS_RECORDINGS_BUCKET = 'recordings-bucket'; });
afterAll(() => {
  if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
  if (oldBucket === undefined) delete process.env.GCS_RECORDINGS_BUCKET; else process.env.GCS_RECORDINGS_BUCKET = oldBucket;
});
it('resolves canonical camera and active site before issuing a durable upload grant', async () => {
  const { service, topology, grants } = fixture();
  await expect(service.createUploadUrl(request, 'tenant-a')).resolves.toHaveProperty('uploadGrantId', ingest.media.uploadGrantId);
  expect(grants.issue).toHaveBeenCalledWith('tenant-a', 'resource-a', 'site-a', { ...request, ttlSeconds: 300 });
  expect(topology.send.mock.invocationCallOrder[0]).toBeLessThan(grants.issue.mock.invocationCallOrder[0]);
});
it('keeps legacy GCS request compatibility without inventing predeclared size or checksum', async () => {
  const { service, grants } = fixture();
  await service.createUploadUrl({ recordingId: 'recording-a', camera: { id: 'resource-a' }, contentType: 'video/mp4' }, 'tenant-a');
  expect(grants.issue.mock.calls[0][3]).not.toHaveProperty('sizeBytes'); expect(grants.issue.mock.calls[0][3]).not.toHaveProperty('md5Base64');
});
it('rejects short/foreign camera and caller-selected provider fields before granting any write', async () => {
  const { service, grants } = fixture();
  await expect(service.createUploadUrl({ ...request, camera: { id: 'cam-02' } }, 'tenant-a')).rejects.toBeInstanceOf(BadRequestException);
  await expect(service.createUploadUrl({ ...request, bindingId: 'attacker' } as never, 'tenant-a')).rejects.toBeInstanceOf(BadRequestException);
  await expect(service.createUploadUrl(request, 'tenant-b')).rejects.toBeInstanceOf(BadRequestException); expect(grants.issue).not.toHaveBeenCalled();
});
it('rechecks current canonical camera/site before resolving native upload facts', async () => {
  const { service, grants } = fixture();
  await expect(service.verifyIngest({ ...ingest, site: { id: 'foreign' } }, 'tenant-a')).rejects.toBeInstanceOf(BadRequestException); expect(grants.verify).not.toHaveBeenCalled();
  await expect(service.verifyIngest(ingest, 'tenant-a')).resolves.toEqual({ verified: true }); expect(grants.verify).toHaveBeenCalledWith('tenant-a', ingest);
});
it('does not treat a legacy caller object tuple as authority when no matching grant exists', async () => {
  const { service, grants } = fixture(); grants.verify.mockRejectedValue(new NotFoundException());
  await expect(service.verifyIngest({ ...ingest, media: { bucket: 'recordings-bucket', objectKey: 'tenants/tenant-a/recordings/resource-a/clip.mp4' } }, 'tenant-a')).rejects.toBeInstanceOf(NotFoundException);
});
it('preserves existing historical GCS read policy while the grant writer is unavailable', () => {
  const { service } = fixture(); expect(() => service.assertReadAllowed('recordings-bucket')).not.toThrow(); expect(() => service.assertReadAllowed('foreign-bucket')).toThrow(NotFoundException);
});
