import express from 'express';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import type { RequestUser } from '../../auth/types';
import { MobileRecordingExportProxyService } from './mobile-recording-export-proxy.service';

const user: RequestUser = {
  sub: 'user-a',
  tenantId: 'tenant-a',
  principalType: 'user',
  roles: ['viewer'],
  permissions: ['recording.signed_urls.export'],
  raw: {},
};

describe('MobileRecordingExportProxyService', () => {
  let owner: Server;
  let ownerPort: number;
  let ownerCalls: Array<Record<string, unknown>>;
  const resolver = { resolveAllowedCameraIds: jest.fn() };

  beforeAll(async () => {
    ownerCalls = [];
    owner = createServer((req, res) => {
      ownerCalls.push({
        url: req.url,
        method: req.method,
        headers: req.headers,
      });
      if (
        req.headers['x-internal-token'] !== 'proxy-test-token' ||
        req.headers['x-veyviz-tenant-id'] !== 'tenant-a' ||
        req.headers['x-veyviz-principal-id'] !== 'user-a' ||
        req.headers['x-veyviz-allowed-camera-ids'] !== '["camera-a"]'
      ) {
        res.statusCode = 404;
        res.end();
        return;
      }
      if (req.headers.range === 'bytes=invalid-multiple-range') {
        res.statusCode = 416;
        res.setHeader('Content-Range', 'bytes */5');
        res.setHeader('Accept-Ranges', 'bytes');
        res.end();
        return;
      }
      const body = req.headers.range === 'bytes=1-2' ? 'el' : 'hello';
      res.statusCode = req.headers.range ? 206 : 200;
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(body.length));
      res.setHeader('Accept-Ranges', 'bytes');
      if (req.headers.range) res.setHeader('Content-Range', 'bytes 1-2/5');
      res.end(req.method === 'HEAD' ? undefined : body);
    });
    await new Promise<void>((resolve) => owner.listen(0, '127.0.0.1', resolve));
    ownerPort = (owner.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      owner.close((error) => (error ? reject(error) : resolve())),
    );
  });

  beforeEach(() => {
    ownerCalls.length = 0;
    jest.clearAllMocks();
    resolver.resolveAllowedCameraIds.mockResolvedValue(['camera-a']);
    process.env.INTERNAL_SERVICE_TOKEN = 'proxy-test-token';
    process.env.RECORDINGS_INTERNAL_HTTP_HOST = '127.0.0.1';
    process.env.RECORDINGS_INTERNAL_HTTP_PORT = String(ownerPort);
    process.env.RECORDINGS_INTERNAL_HTTP_TLS_ENABLED = 'false';
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.RECORDINGS_INTERNAL_HTTP_HOST;
    delete process.env.RECORDINGS_INTERNAL_HTTP_PORT;
    delete process.env.RECORDINGS_INTERNAL_HTTP_TLS_ENABLED;
  });

  function appFor(service: MobileRecordingExportProxyService) {
    const app = express();
    const handler =
      (headOnly: boolean) =>
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
      ) => {
        (req as express.Request & { id?: string }).id = 'request-1';
        void service
          .stream({
            tenantId: req.params.tenantId,
            jobId: req.params.jobId,
            user,
            request: req,
            response: res,
            headOnly,
          })
          .catch(next);
      };
    app.get('/download/:tenantId/:jobId', handler(false));
    app.head('/download/:tenantId/:jobId', handler(true));
    app.use(
      (
        error: { status?: number; statusCode?: number },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => res.status(error.status ?? error.statusCode ?? 500).end(),
    );
    return app;
  }

  it('streams private bytes through one authenticated owner hop', async () => {
    const service = new MobileRecordingExportProxyService(resolver as never);
    const response = await request(appFor(service))
      .get('/download/tenant-a/job-1')
      .expect(200);

    expect(response.body).toEqual(Buffer.from('hello'));
    expect(response.headers).toEqual(
      expect.objectContaining({
        'content-type': 'video/mp4',
        'content-length': '5',
        'accept-ranges': 'bytes',
        'cache-control': 'private, no-store, max-age=0',
        'x-content-type-options': 'nosniff',
      }),
    );
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-a'],
      'recording.signed_urls.export',
      expect.any(String),
      'request-1',
    );
    expect(ownerCalls).toHaveLength(1);
    expect(JSON.stringify(response.headers)).not.toMatch(
      /x-internal-token|gs:\/\//,
    );
  });

  it('passes one byte range and rejects multiple ranges without exposing owner data', async () => {
    const service = new MobileRecordingExportProxyService(resolver as never);
    const app = appFor(service);
    const partial = await request(app)
      .get('/download/tenant-a/job-1')
      .set('Range', 'bytes=1-2')
      .expect(206);
    expect(partial.body).toEqual(Buffer.from('el'));
    expect(partial.headers['content-range']).toBe('bytes 1-2/5');

    const invalid = await request(app)
      .get('/download/tenant-a/job-1')
      .set('Range', 'bytes=0-1,3-4')
      .expect(416);
    expect(invalid.text).toBe('');
    expect(invalid.headers['content-range']).toBe('bytes */5');
  });

  it('fails closed before the owner for cross-tenant or empty camera scope', async () => {
    const service = new MobileRecordingExportProxyService(resolver as never);
    const app = appFor(service);
    await request(app).get('/download/tenant-b/job-1').expect(403);
    expect(ownerCalls).toHaveLength(0);

    resolver.resolveAllowedCameraIds.mockResolvedValue([]);
    await request(app).get('/download/tenant-a/job-1').expect(404);
    expect(ownerCalls).toHaveLength(0);
  });
});
