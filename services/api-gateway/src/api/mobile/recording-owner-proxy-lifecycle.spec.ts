import { createServer, type Server, type ServerResponse } from 'node:http';
import { openRecordingOwnerMediaStream } from './mobile-recording-export-proxy.service';

describe('Recordings owner HTTP cancellation', () => {
  let server: Server;
  let handler: (response: ServerResponse, method?: string) => void;
  let port: number;
  const environment = process.env;
  beforeAll(async () => {
    server = createServer((request, response) => handler(response, request.method));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });
  beforeEach(() => {
    process.env = { ...environment, INTERNAL_SERVICE_TOKEN: 'unit-test-owner-token', RECORDINGS_INTERNAL_HTTP_HOST: '127.0.0.1',
      RECORDINGS_INTERNAL_HTTP_PORT: String(port), RECORDINGS_INTERNAL_HTTP_TLS_ENABLED: 'false' };
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  });
  afterEach(() => { process.env = environment; });
  afterAll(async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });

  it('cancels the socket before owner response headers instead of leaving a pending media open', async () => {
    let entered!: () => void, closed!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const ownerClosed = new Promise<void>(resolve => { closed = resolve; });
    handler = response => { response.once('close', closed); entered(); };
    const abort = new AbortController();
    const pending = openRecordingOwnerMediaStream({ tenantId: 'tenant-A', recordingId: 'rec-A', cameraId: 'resource-A', signal: abort.signal });
    const rejection = expect(pending).rejects.toThrow();
    await ready; abort.abort();
    await rejection; await ownerClosed;
  });

  it('destroys an already-open owner body and consumes transport errors on abort', async () => {
    let closed!: () => void;
    const ownerClosed = new Promise<void>(resolve => { closed = resolve; });
    handler = response => {
      response.once('close', closed); response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '1000' }); response.write('video');
    };
    const abort = new AbortController();
    const upstream = await openRecordingOwnerMediaStream({ tenantId: 'tenant-A', recordingId: 'rec-A', cameraId: 'resource-A', signal: abort.signal });
    const readerClosed = new Promise<void>(resolve => upstream.once('close', resolve));
    abort.abort(); await readerClosed; await ownerClosed;
    expect(upstream.destroyed).toBe(true);
  });
  it('uses an actual owner HEAD request and receives zero media bytes', async () => {
    let method: string | undefined;
    handler = (response, actualMethod) => { method = actualMethod; response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '123' }); response.end(); };
    const upstream = await openRecordingOwnerMediaStream({ tenantId: 'tenant-A', recordingId: 'rec-A', cameraId: 'resource-A', headOnly: true });
    let bytes = 0;
    for await (const chunk of upstream) bytes += Buffer.byteLength(chunk);
    expect(method).toBe('HEAD'); expect(upstream.headers['content-length']).toBe('123'); expect(bytes).toBe(0);
  });
});
