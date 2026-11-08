import { EventEmitter } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { NotFoundException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrivateObjectRangeError, StorageService } from '../../services/storage.service';
import { RecordingsService } from '../../services/recordings.service';
import { RecordingExportInternalHttpGuard } from '../recording-exports/recording-export-internal-http.controller';
import { RecordingContentInternalHttpController } from './recording-content-internal-http.controller';

describe('RecordingContentInternalHttpController private owner boundary', () => {
  function fixture(headers: Record<string, unknown> = {}) {
    const request = Object.assign(new EventEmitter(), { headers: { 'x-veyviz-tenant-id': 'tenant-A', 'x-veyviz-camera-id': 'resource-A', range: 'bytes=0-2', ...headers }, rawHeaders: [], aborted: false });
    const chunks: Buffer[] = [], responseHeaders: Record<string, string> = {};
    const response = Object.assign(new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }), {
      status: jest.fn().mockReturnThis(), setHeader: jest.fn((name: string, value: string) => { responseHeaders[name.toLowerCase()] = value; }),
    });
    const source = Readable.from('abc');
    const recordings = { openOwnedMedia: jest.fn().mockResolvedValue({ stream: source, statusCode: 206, contentType: 'video/mp4', contentLength: 3, acceptRanges: 'bytes', contentRange: 'bytes 0-2/10' }) };
    return { request, response, chunks, responseHeaders, source, recordings, controller: new RecordingContentInternalHttpController(recordings as never) };
  }
  it('requires the actual internal-token guard and never opens without validated tenant/camera headers', async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, RecordingContentInternalHttpController)).toContain(RecordingExportInternalHttpGuard);
    const f = fixture({ 'x-veyviz-camera-id': undefined });
    await expect(f.controller.get('rec-A', f.request as never, f.response as never)).rejects.toMatchObject({ status: 404 });
    expect(f.recordings.openOwnedMedia).not.toHaveBeenCalled();
    const environment = process.env;
    process.env = { ...environment, INTERNAL_SERVICE_TOKEN: 'unit-owner-token' }; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    try {
      const context = { switchToHttp: () => ({ getRequest: () => f.request, getResponse: () => f.response }) };
      expect(() => new RecordingExportInternalHttpGuard().canActivate(context as never)).toThrow();
    } finally { process.env = environment; }
  });
  it('passes only canonical scope and Range to the owner and returns private coherent byte headers', async () => {
    const f = fixture();
    await f.controller.get('rec-A', f.request as never, f.response as never);
    expect(f.recordings.openOwnedMedia).toHaveBeenCalledWith('rec-A', 'tenant-A', ['resource-A'], 'bytes=0-2', expect.any(AbortSignal));
    expect(f.response.status).toHaveBeenCalledWith(206);
    expect(f.responseHeaders).toMatchObject({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-range': 'bytes 0-2/10', 'content-length': '3' });
    expect(Buffer.concat(f.chunks).toString()).toBe('abc');
  });
  it('rejects duplicated tenant, camera and range headers before opening bytes', async () => {
    for (const name of ['x-veyviz-tenant-id', 'x-veyviz-camera-id', 'range']) {
      const f = fixture(); f.request.rawHeaders = [name, 'first', name.toUpperCase(), 'second'] as never;
      await expect(f.controller.get('rec-A', f.request as never, f.response as never)).rejects.toMatchObject({ status: 404 });
      expect(f.recordings.openOwnedMedia).not.toHaveBeenCalled();
    }
  });
  it('returns an actual unsatisfied-range size without opening bytes or leaking provider error details', async () => {
    const f = fixture();
    f.recordings.openOwnedMedia.mockRejectedValueOnce(new PrivateObjectRangeError(10));
    await f.controller.get('rec-A', f.request as never, f.response as never);
    expect(f.response.status).toHaveBeenCalledWith(416);
    expect(f.responseHeaders['content-range']).toBe('bytes */10');
    const failed = fixture(); failed.recordings.openOwnedMedia.mockRejectedValueOnce(new Error('private-provider-address-and-key'));
    await expect(failed.controller.get('rec-A', failed.request as never, failed.response as never)).rejects.toMatchObject({ status: 503, message: 'Recording source unavailable' });
  });
  it('cancels before awaiting media and destroys a late reader without serving bytes', async () => {
    const f = fixture(); let resolve!: (value: unknown) => void;
    f.recordings.openOwnedMedia.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const pending = f.controller.get('rec-A', f.request as never, f.response as never);
    const signal = f.recordings.openOwnedMedia.mock.calls[0][4] as AbortSignal;
    f.request.emit('aborted'); expect(signal.aborted).toBe(true);
    resolve({ stream: f.source, statusCode: 206, contentType: 'video/mp4', contentLength: 3, acceptRanges: 'bytes', contentRange: 'bytes 0-2/10' });
    await pending;
    expect(f.source.destroyed).toBe(true); expect(f.chunks).toEqual([]);
    expect(f.request.listenerCount('aborted')).toBe(0);
  });
  it.each(['legacy', 'bound'])('serves %s HEAD from private metadata only, with zero video readers', async kind => {
    const f = fixture({ 'x-veyviz-bucket-id': 'forged-current-default' });
    const reference = { owner: 'recordings', tenantId: 'tenant-A', cameraId: 'resource-A', objectKey: 'tenants/tenant-A/recordings/resource-A/rec-A.mp4',
      ...(kind === 'bound' ? { provider: 's3', bindingId: 'original-binding', bindingRevision: 'v1', version: 'old-version' } : { bucketName: 'original-bucket' }) };
    const metadata = { id: 'rec-A', tenantId: 'tenant-A', cameraId: 'resource-A', objectKey: reference.objectKey,
      ...(kind === 'bound' ? { storedObject: reference } : { bucket: 'original-bucket' }) };
    const recordings = { getMediaMetadata: jest.fn().mockResolvedValue(metadata), openOwnedMedia: jest.fn() };
    const storage = { readStoredObjectMetadata: jest.fn().mockResolvedValue({ contentType: 'video/mp4', sizeBytes: 123, etag: 'verified-etag' }), openStoredObjectRead: jest.fn(), createReadStream: jest.fn() };
    const controller = new RecordingContentInternalHttpController(recordings as never, storage as never);
    await controller.head('rec-A', f.request as never, f.response as never);
    expect(recordings.getMediaMetadata).toHaveBeenCalledWith('rec-A', 'tenant-A', ['resource-A']);
    expect(storage.readStoredObjectMetadata).toHaveBeenCalledWith(reference);
    expect(f.response.status).toHaveBeenCalledWith(200);
    expect(f.responseHeaders).toMatchObject({ 'content-length': '123', 'content-type': 'video/mp4', 'accept-ranges': 'bytes', etag: 'verified-etag' });
    expect(f.responseHeaders['content-range']).toBeUndefined(); expect(f.chunks).toEqual([]);
    expect(recordings.openOwnedMedia).not.toHaveBeenCalled(); expect(storage.openStoredObjectRead).not.toHaveBeenCalled(); expect(storage.createReadStream).not.toHaveBeenCalled();
  });
  it('denies wrong-camera or missing original-bucket HEAD metadata before provider I/O', async () => {
    for (const change of [{ cameraId: 'foreign-camera' }, { bucket: undefined }]) {
      const f = fixture();
      const recordings = { getMediaMetadata: jest.fn().mockResolvedValue({ tenantId: 'tenant-A', cameraId: 'resource-A', objectKey: 'tenants/tenant-A/recordings/resource-A/rec-A.mp4', bucket: 'original-bucket', ...change }), openOwnedMedia: jest.fn() };
      const storage = { readStoredObjectMetadata: jest.fn(), openStoredObjectRead: jest.fn() };
      await expect(new RecordingContentInternalHttpController(recordings as never, storage as never).head('rec-A', f.request as never, f.response as never)).rejects.toMatchObject({ status: 404 });
      expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled(); expect(storage.openStoredObjectRead).not.toHaveBeenCalled();
    }
  });
});

describe('Recording owner actual HEAD route dispatch', () => {
  let app: INestApplication;
  const environment = process.env;
  const recordings = {
    getMediaMetadata: jest.fn(async (_id: string, tenant: string, cameras: string[]) => {
      if (tenant !== 'tenant-A' || !cameras.includes('resource-A')) throw new NotFoundException('Recording not found');
      return { tenantId: 'tenant-A', cameraId: 'resource-A', objectKey: 'tenants/tenant-A/recordings/resource-A/rec-A.mp4', bucket: 'original-bucket' };
    }), openOwnedMedia: jest.fn(),
  };
  const storage = { readStoredObjectMetadata: jest.fn(async () => ({ contentType: 'video/mp4', sizeBytes: 123 })), openStoredObjectRead: jest.fn(), createReadStream: jest.fn() };
  beforeAll(async () => {
    process.env = { ...environment, INTERNAL_SERVICE_TOKEN: 'unit-head-owner-token' }; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const module = await Test.createTestingModule({ controllers: [RecordingContentInternalHttpController], providers: [RecordingExportInternalHttpGuard,
      { provide: RecordingsService, useValue: recordings }, { provide: StorageService, useValue: storage }] }).compile();
    app = module.createNestApplication(); await app.init();
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => { if (app) await app.close(); process.env = environment; });
  it('dispatches HEAD before GET, returns native facts and never opens video', async () => {
    const response = await request(app.getHttpServer()).head('/internal/recordings/rec-A/content')
      .set('x-internal-token', 'unit-head-owner-token').set('x-veyviz-tenant-id', 'tenant-A').set('x-veyviz-camera-id', 'resource-A').expect(200);
    expect(response.headers['content-length']).toBe('123'); expect(response.headers['accept-ranges']).toBe('bytes'); expect(response.text).toBeUndefined();
    expect(recordings.openOwnedMedia).not.toHaveBeenCalled(); expect(storage.openStoredObjectRead).not.toHaveBeenCalled(); expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(storage.readStoredObjectMetadata).toHaveBeenCalledTimes(1);
  });
  it('enforces the actual HTTP token guard and current owner camera scope before provider metadata', async () => {
    await request(app.getHttpServer()).head('/internal/recordings/rec-A/content').set('x-veyviz-tenant-id', 'tenant-A').set('x-veyviz-camera-id', 'resource-A').expect(403);
    expect(recordings.getMediaMetadata).not.toHaveBeenCalled();
    await request(app.getHttpServer()).head('/internal/recordings/rec-A/content').set('x-internal-token', 'unit-head-owner-token')
      .set('x-veyviz-tenant-id', 'tenant-A').set('x-veyviz-camera-id', 'foreign-camera').expect(404);
    expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled(); expect(recordings.openOwnedMedia).not.toHaveBeenCalled();
  });
});
