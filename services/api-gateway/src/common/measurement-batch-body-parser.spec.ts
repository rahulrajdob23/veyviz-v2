import express from 'express';
import * as bodyParser from 'body-parser';
import { createServer, request, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { createMeasurementBatchBodyParser } from './measurement-batch-body-parser';

describe('measurement batch pre-parse boundary', () => {
  let server: Server, port: number;
  beforeAll(async () => {
    const app = express();
    app.use(createMeasurementBatchBodyParser());
    app.use(bodyParser.json({ limit: '20mb' }));
    app.all('*', (_req, res) => res.sendStatus(200));
    app.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.sendStatus(error.status ?? 500));
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });
  afterAll(async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
  const send = (body: Buffer, target = '/api/topology/measurement-frames/v2/batch', encoding?: string, contentType = 'application/json') => new Promise<number>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: target, method: 'POST', headers: {
      'content-type': contentType, 'content-length': body.length, ...(encoding ? { 'content-encoding': encoding } : {}),
    } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); });
    req.on('error', reject); req.end(body);
  });
  it('accepts the exact byte limit and rejects one extra UTF-8 byte before the global parser', async () => {
    const limit = MEASUREMENT_V2_LIMITS.maxHttpBatchBytes;
    const exact = Buffer.from(JSON.stringify({ text: 'é'.repeat((limit - 12) / 2) + 'a' }));
    expect(exact.length).toBe(limit);
    expect(await send(exact)).toBe(200);
    expect(await send(Buffer.from(JSON.stringify({ text: 'a'.repeat(limit) })), '/API/TOPOLOGY/MEASUREMENT-FRAMES/V2/BATCH/')).toBe(413);
    expect(await send(Buffer.from(JSON.stringify({ text: 'é'.repeat((limit - 12) / 2) + 'aa' })))).toBe(413);
    expect(await send(Buffer.alloc(limit + 1, ' '), '/api/other')).toBe(400);
    expect(await send(Buffer.from(JSON.stringify({ text: 'a'.repeat(limit) })), '/api/other')).toBe(200);
  });
  it('rejects compressed input rather than expanding a small wire body past the admission limit', async () => {
    expect(await send(gzipSync(Buffer.from(JSON.stringify({ text: 'a'.repeat(MEASUREMENT_V2_LIMITS.maxHttpBatchBytes) }))), undefined, 'gzip')).toBe(415);
  });
  it('refuses form payloads that could otherwise reach the broader parser', async () => {
    expect(await send(Buffer.from('version=1&items=invalid'), undefined, undefined, 'application/x-www-form-urlencoded')).toBe(415);
  });
  it('registers the narrow boundary before the broad JSON parser', () => {
    const main = readFileSync(path.join(__dirname, '..', 'main.ts'), 'utf8');
    expect(main.indexOf('app.use(createMeasurementBatchBodyParser())')).toBeLessThan(main.indexOf('app.use(bodyParser.json('));
  });
});
