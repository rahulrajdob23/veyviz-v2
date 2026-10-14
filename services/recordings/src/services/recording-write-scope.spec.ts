import { of, throwError } from 'rxjs';
import { resolveRecordingWriteCamera } from './recording-write-scope';
import { RecordingsMediaOwnerService } from './media-owner.service';
import { RecordingsDomainService } from '../domains/recordings/recordings.service';

describe('Recording writes respect Site archive without blocking history', () => {
  const priorToken = process.env.INTERNAL_SERVICE_TOKEN;
  const priorBucket = process.env.GCS_RECORDINGS_BUCKET;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'archive-test'; process.env.GCS_RECORDINGS_BUCKET = 'bucket'; });
  afterAll(() => {
    if (priorToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = priorToken;
    if (priorBucket === undefined) delete process.env.GCS_RECORDINGS_BUCKET; else process.env.GCS_RECORDINGS_BUCKET = priorBucket;
  });
  const camera = { tenantId: 't', id: 'registered-camera', cameraId: 'local', siteId: 's' };
  const setup = (status?: string) => {
    const send = jest.fn(({ cmd }) => of(cmd === 'cameras.list'
      ? { data: [camera], meta: { page: 1, limit: 2 } }
      : { data: [{ tenantId: 't', id: 's', ...(status ? { status } : {}) }] }));
    return { send };
  };
  const body = { recordingId: 'r', camera: { id: 'registered-camera' }, floor: { id: 'a' }, zone: { id: 'z' },
    time: { start: 100, end: 200 }, media: { bucket: 'bucket', objectKey: 'tenants/t/r.mp4' } };
  it.each(['active', undefined])('resolves camera-owned Site with status %s when the caller omits site', async (status) => {
    const topology = setup(status);
    expect(await resolveRecordingWriteCamera('t', 'local', undefined, (cmd, payload) =>
      Promise.resolve(cmd === 'cameras.list' ? { data: [camera], meta: { page: 1, limit: 2 } } : { data: [{ tenantId: 't', id: 's', status }] }))).toEqual({ cameraId: 'registered-camera', siteId: 's' });
    const ingest = jest.fn().mockResolvedValue({ id: 'r' });
    await new RecordingsDomainService({ ingest } as never, topology as never).ingest({ tenantId: 't', internalToken: 'archive-test', body });
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest).toHaveBeenCalledWith({ ...body, site: { id: 's' } }, 't');
  });
  it.each([undefined, { id: 's' }])('blocks archived ingest with site=%s before persistence', async (site) => {
    const ingest = jest.fn(); const topology = setup('archived');
    const domain = new RecordingsDomainService({ ingest } as never, topology as never);
    await expect(domain.ingest({ tenantId: 't', internalToken: 'archive-test', body: { ...body, site } })).rejects.toMatchObject({ status: 403 });
    expect(ingest).not.toHaveBeenCalled();
  });
  it('blocks upload URL creation before signing for an archived owning Site', async () => {
    const createSignedUploadUrl = jest.fn(); const service = new RecordingsMediaOwnerService({ createSignedUploadUrl } as never, setup('archived') as never);
    await expect(service.createUploadUrl({ recordingId: 'r', camera: body.camera, contentType: 'video/mp4' }, 't')).rejects.toMatchObject({ status: 403 });
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });
  it('rejects a supplied different Site even when it is active', async () => {
    const ingest = jest.fn(); const domain = new RecordingsDomainService({ ingest } as never, setup('active') as never);
    await expect(domain.ingest({ tenantId: 't', internalToken: 'archive-test', body: { ...body, site: { id: 'other' } } })).rejects.toMatchObject({ status: 400 });
    expect(ingest).not.toHaveBeenCalled();
  });
  it.each([{ data: [] }, { data: [camera, camera] }, { data: [{ ...camera, tenantId: 'foreign' }] }])('fails closed for missing, ambiguous or foreign camera owner', async ({ data }) => {
    await expect(resolveRecordingWriteCamera('t', 'registered-camera', undefined, async () => ({ data, meta: { page: 1, limit: 2 } }))).rejects.toMatchObject({ status: 400 });
  });
  it('fails closed when Topology owner lookup is unavailable', async () => {
    const ingest = jest.fn(); const domain = new RecordingsDomainService({ ingest } as never,
      { send: () => throwError(() => new Error('owner unavailable')) } as never);
    await expect(domain.ingest({ tenantId: 't', internalToken: 'archive-test', body })).rejects.toThrow('owner unavailable');
    expect(ingest).not.toHaveBeenCalled();
  });
  it.each([{ data: [] }, { data: [{ tenantId: 'foreign', id: 's' }] }, { data: [{ tenantId: 't', id: 's' }, { tenantId: 't', id: 's' }] },
    { data: [{ tenantId: 't', id: 's', status: 'unknown' }] }])('rejects missing, foreign, duplicate or invalid Site owners', async ({ data }) => {
    await expect(resolveRecordingWriteCamera('t', 'registered-camera', undefined, async (cmd) => cmd === 'cameras.list'
      ? { data: [camera], meta: { page: 1, limit: 2 } } : { data })).rejects.toMatchObject({ status: 400 });
  });
  it('keeps existing recording reads independent of archived write guards', async () => {
    const get = jest.fn().mockResolvedValue({ id: 'historical' }); const topology = setup('archived');
    const domain = new RecordingsDomainService({ get } as never, topology as never);
    expect(await domain.get({ tenantId: 't', internalToken: 'archive-test', id: 'historical' })).toEqual({ id: 'historical' });
    expect(topology.send).not.toHaveBeenCalled();
  });
});
