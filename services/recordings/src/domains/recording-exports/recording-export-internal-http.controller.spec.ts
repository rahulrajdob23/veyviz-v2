import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Readable } from 'node:stream';
import request from 'supertest';
import { PrivateObjectRangeError } from '../../services/storage.service';
import {
  RecordingExportInternalHttpController,
  RecordingExportInternalHttpGuard,
} from './recording-export-internal-http.controller';
import { RecordingExportsDomainService } from './recording-exports.service';

describe('RecordingExportInternalHttpController', () => {
  const internalToken = 'recordings-http-test-token';
  const basePath = '/internal/mobile/v1/recording-exports/job-1/content';
  let app: INestApplication;
  let download: jest.Mock;

  beforeAll(async () => {
    process.env.INTERNAL_SERVICE_TOKEN = internalToken;
    download = jest.fn().mockImplementation(async (input: Record<string, unknown>) => {
      if (
        input.tenantId !== 'tenant-a' ||
        input.principalId !== 'principal-1' ||
        !Array.isArray(input.allowedCameraIds) ||
        !input.allowedCameraIds.includes('cam-1')
      ) {
        throw new NotFoundException('recording export job not found');
      }
      if (
        input.rangeHeader === 'bytes=invalid' ||
        (typeof input.rangeHeader === 'string' && input.rangeHeader.includes(','))
      ) {
        throw new PrivateObjectRangeError(5);
      }
      if (input.rangeHeader === 'bytes=error') {
        throw new Error('storage failed at gs://private-bucket/private-object');
      }
      if (input.rangeHeader === 'bytes=1-2') {
        return {
          stream: Readable.from(Buffer.from('el')),
          statusCode: 206,
          contentLength: 2,
          contentType: 'video/mp4',
          acceptRanges: 'bytes',
          contentRange: 'bytes 1-2/5',
          etag: 'opaque-etag',
        };
      }
      return {
        stream: Readable.from(Buffer.from('hello')),
        statusCode: 200,
        contentLength: 5,
        contentType: 'video/mp4',
        acceptRanges: 'bytes',
        etag: 'opaque-etag',
      };
    });
    const module = await Test.createTestingModule({
      controllers: [RecordingExportInternalHttpController],
      providers: [
        RecordingExportInternalHttpGuard,
        { provide: RecordingExportsDomainService, useValue: { download } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  beforeEach(() => download.mockClear());

  const authorized = () =>
    request(app.getHttpServer())
      .get(basePath)
      .set('x-internal-token', internalToken)
      .set('x-veyviz-tenant-id', 'tenant-a')
      .set('x-veyviz-principal-id', 'principal-1')
      .set('x-veyviz-allowed-camera-ids', JSON.stringify(['cam-1']));

  it('denies an unauthenticated request before owner lookup', async () => {
    const response = await request(app.getHttpServer()).get(basePath).expect(403);

    expect(download).not.toHaveBeenCalled();
    expect(response.headers['cache-control']).toBe('private, no-store, max-age=0');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(JSON.stringify(response.body)).not.toContain(internalToken);
  });

  it('fails closed with the same response for missing and cross-camera scope', async () => {
    const missing = await request(app.getHttpServer())
      .get(basePath)
      .set('x-internal-token', internalToken)
      .set('x-veyviz-tenant-id', 'tenant-a')
      .set('x-veyviz-principal-id', 'principal-1')
      .expect(404);
    expect(download).not.toHaveBeenCalled();

    const crossed = await request(app.getHttpServer())
      .get(basePath)
      .set('x-internal-token', internalToken)
      .set('x-veyviz-tenant-id', 'tenant-a')
      .set('x-veyviz-principal-id', 'principal-1')
      .set('x-veyviz-allowed-camera-ids', JSON.stringify(['cam-2']))
      .expect(404);
    expect(crossed.body).toEqual(missing.body);
  });

  it.each([
    ['tenant', 'wrong-tenant', 'principal-1'],
    ['principal', 'tenant-a', 'wrong-principal'],
  ])('fails closed for cross-%s identity', async (_case, tenantId, principalId) => {
    await request(app.getHttpServer())
      .get(basePath)
      .set('x-internal-token', internalToken)
      .set('x-veyviz-tenant-id', tenantId)
      .set('x-veyviz-principal-id', principalId)
      .set('x-veyviz-allowed-camera-ids', JSON.stringify(['cam-1']))
      .expect(404);
  });

  it('streams a complete private response with hardened headers', async () => {
    const response = await authorized().expect(200);

    expect(response.headers).toEqual(
      expect.objectContaining({
        'content-length': '5',
        'content-type': 'video/mp4',
        'accept-ranges': 'bytes',
        etag: 'opaque-etag',
        'cache-control': 'private, no-store, max-age=0',
        'x-content-type-options': 'nosniff',
      }),
    );
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'principal-1',
        jobId: 'job-1',
        allowedCameraIds: ['cam-1'],
      }),
    );
    expect(JSON.stringify(response.headers)).not.toMatch(/gs:\/\/|bucket|objectKey|signedUrl/i);
  });

  it('streams one byte range as 206', async () => {
    const response = await authorized().set('Range', 'bytes=1-2').expect(206);

    expect(response.headers).toEqual(
      expect.objectContaining({
        'content-length': '2',
        'content-range': 'bytes 1-2/5',
        'accept-ranges': 'bytes',
      }),
    );
  });

  it('maps an invalid range to 416 with the owner size hint', async () => {
    const response = await authorized().set('Range', 'bytes=invalid').expect(416);

    expect(response.headers['content-range']).toBe('bytes */5');
    expect(response.headers['accept-ranges']).toBe('bytes');
    expect(response.headers['cache-control']).toBe('private, no-store, max-age=0');
    expect(response.text).toBe('');
  });

  it('rejects multiple byte ranges', async () => {
    const response = await authorized().set('Range', 'bytes=0-1,3-4').expect(416);

    expect(response.headers['content-range']).toBe('bytes */5');
  });

  it('sanitizes private storage failures at the HTTP boundary', async () => {
    const response = await authorized().set('Range', 'bytes=error').expect(503);

    expect(response.body.message).toBe('recording export download unavailable');
    expect(JSON.stringify(response.body)).not.toMatch(/gs:\/\/|private-bucket|private-object/i);
  });

  it('supports HEAD without streaming a body', async () => {
    const response = await request(app.getHttpServer())
      .head(basePath)
      .set('x-internal-token', internalToken)
      .set('x-veyviz-tenant-id', 'tenant-a')
      .set('x-veyviz-principal-id', 'principal-1')
      .set('x-veyviz-allowed-camera-ids', JSON.stringify(['cam-1']))
      .set('Range', 'bytes=1-2')
      .expect(206);

    expect(response.headers['content-length']).toBe('2');
    expect(response.headers['content-range']).toBe('bytes 1-2/5');
    expect(response.text).toBeUndefined();
  });

  it('does not accept a mutating method', async () => {
    await request(app.getHttpServer())
      .post(basePath)
      .set('x-internal-token', internalToken)
      .expect(404);
  });
});
