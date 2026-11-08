jest.mock('../mobile/mobile-recording-export-proxy.service', () => ({ openRecordingOwnerMediaStream: jest.fn() }));
import { Readable } from 'node:stream';
import { of } from 'rxjs';
import { MediaService } from './media.service';
import { openRecordingOwnerMediaStream } from '../mobile/mobile-recording-export-proxy.service';
const open = openRecordingOwnerMediaStream as jest.MockedFunction<typeof openRecordingOwnerMediaStream>;
function fixture(change: Record<string, unknown> = {}) {
  process.env.RECORDINGS_SERVICE_HOST = 'recordings-service'; process.env.ALERTS_SERVICE_HOST = 'alerts-service'; process.env.INTERNAL_SERVICE_TOKEN = 'unit-test-token';
  const metadata = { id: 'rec-a', tenantId: 'tenant-a', cameraId: 'cam-a', ownerStream: true, objectKey: 'tenants/tenant-a/recordings/cam-a/rec-a.mp4',
    storedObject: { provider: 'nas', bindingId: 'nas-a', bindingRevision: 'v1', version: 'inode-version', tenantId: 'tenant-a', cameraId: 'cam-a', objectKey: 'tenants/tenant-a/recordings/cam-a/rec-a.mp4' }, ...change };
  const storage = { createReadStream: jest.fn() };
  const service = new MediaService(storage as never, { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) } as never);
  (service as unknown as { recordingsClient: unknown }).recordingsClient = { send: jest.fn().mockReturnValue(of(metadata)) };
  return { service, storage };
}
const user = { sub: 'user-a', principalType: 'user' as const, tenantId: 'tenant-a', roles: ['viewer'], permissions: [], raw: {} };
function upstream(status = 206, change: Record<string, string> = {}) {
  return Object.assign(Readable.from('video'), { statusCode: status, headers: { 'content-type': 'video/mp4', 'content-length': '5', 'content-range': 'bytes 0-4/10', 'accept-ranges': 'bytes', ...change } });
}
describe('provider owner stream proxy', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => { delete process.env.RECORDINGS_SERVICE_HOST; delete process.env.ALERTS_SERVICE_HOST; delete process.env.INTERNAL_SERVICE_TOKEN; });
  it('keeps filesystem bytes at the owner and preserves authenticated range/private headers', async () => {
    const { service, storage } = fixture(); open.mockResolvedValue(upstream() as never);
    const result = await service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=0-4' });
    expect(open).toHaveBeenCalledWith({ tenantId: 'tenant-a', recordingId: 'rec-a', cameraId: 'cam-a', range: 'bytes=0-4' });
    expect(result).toMatchObject({ statusCode: 206, contentLength: 5, contentType: 'video/mp4', headers: { 'cache-control': 'private, no-store', 'content-range': 'bytes 0-4/10' } });
    expect(storage.createReadStream).not.toHaveBeenCalled(); result.stream.destroy();
  });
  it.each([{ tenantId: 'other' }, { cameraId: 'cam-b' }, { storedObject: { tenantId: 'other' } }])('denies mismatched owner metadata before opening', async change => {
    const { service } = fixture(change); await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user })).rejects.toThrow(); expect(open).not.toHaveBeenCalled();
  });
  it.each([['content-type', 'text/html'], ['content-length', 'NaN']])('rejects invalid owner %s and closes bytes', async (key, value) => {
    const { service } = fixture(); const data = upstream(200, { [key]: value }); open.mockResolvedValue(data as never);
    await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user })).rejects.toThrow('unavailable'); expect(data.destroyed).toBe(true);
  });
  it('retains truthful owner failure without falling back to GCS', async () => {
    const { service, storage } = fixture(); const data = upstream(503); open.mockResolvedValue(data as never);
    await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user })).rejects.toThrow('unavailable'); expect(data.destroyed).toBe(true); expect(storage.createReadStream).not.toHaveBeenCalled();
  });
  it.each([
    [206, { 'content-range': 'bytes 1-5/10' }],
    [206, { 'content-range': 'bytes 0-9/10' }],
    [206, { 'content-range': 'bytes 0-4/4' }],
    [206, { 'content-range': 'bytes 0-4/*' }],
    [206, { 'content-range': 'bytes 0-4/9007199254740992' }],
    [206, { 'accept-ranges': 'none' }],
    [200, { 'content-range': 'bytes 0-4/10' }],
  ] as Array<[number, Record<string, string>]>)('rejects incoherent %s owner range headers %j before piping', async (status, change) => {
    const { service } = fixture(); const data = upstream(status, change); open.mockResolvedValue(data as never);
    await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=0-4' })).rejects.toThrow('unavailable');
    expect(data.destroyed).toBe(true);
  });
  it.each([['bytes=5-', 'bytes 5-9/10'], ['bytes=-5', 'bytes 5-9/10'], ['bytes=0-999', 'bytes 0-4/5']])('accepts coherent open/suffix/clamped range %s', async (requested, returned) => {
    const { service } = fixture(); const data = upstream(206, { 'content-range': returned }); open.mockResolvedValue(data as never);
    const result = await service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: requested });
    expect(result.headers['content-range']).toBe(returned); result.stream.destroy();
  });
  it('preserves a valid 416 size but rejects unknown or unsafe owner range sizes', async () => {
    const { service } = fixture();
    open.mockResolvedValueOnce(upstream(416, { 'content-range': 'bytes */10' }) as never);
    await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=99-' })).rejects.toMatchObject({ contentRange: 'bytes */10', status: 416 });
    open.mockResolvedValueOnce(upstream(416, { 'content-range': 'bytes */9007199254740992' }) as never);
    await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=99-' })).rejects.toMatchObject({ status: 503 });
  });
  it('accepts full 200 only without a requested byte range or Content-Range', async () => {
    const { service } = fixture();
    const complete = upstream(200); delete (complete.headers as Record<string, string>)['content-range']; open.mockResolvedValueOnce(complete as never);
    const result = await service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user });
    expect(result.statusCode).toBe(200); result.stream.destroy();
    const ignored = upstream(200); delete (ignored.headers as Record<string, string>)['content-range']; open.mockResolvedValueOnce(ignored as never);
    await expect(service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=0-4' })).rejects.toThrow('unavailable');
    expect(ignored.destroyed).toBe(true);
  });
  it('threads cancellation into owner open and destroys the returned reader when aborted', async () => {
    const { service } = fixture(); const abort = new AbortController(); const data = upstream(); open.mockResolvedValue(data as never);
    const result = await service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=0-4', signal: abort.signal });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ signal: abort.signal }));
    abort.abort(); expect(result.stream.destroyed).toBe(true);
  });
  it.each(['legacy', 'bound'])('routes %s HEAD through authenticated owner metadata without a Gateway video read', async kind => {
    const { service, storage } = fixture(kind === 'legacy' ? { ownerStream: false, storedObject: undefined, bucket: 'original-bucket' } : {});
    const data = upstream(200); delete (data.headers as Record<string, string>)['content-range']; open.mockResolvedValueOnce(data as never);
    const result = await service.streamRecordingClip({ tenantId: 'tenant-a', recordingId: 'rec-a', user, rangeHeader: 'bytes=0-4', headOnly: true });
    expect(open).toHaveBeenCalledWith({ tenantId: 'tenant-a', recordingId: 'rec-a', cameraId: 'cam-a', headOnly: true, range: undefined });
    expect(result).toMatchObject({ headOnly: true, statusCode: 200, contentLength: 5 });
    expect(storage.createReadStream).not.toHaveBeenCalled(); result.stream.destroy();
  });
});
