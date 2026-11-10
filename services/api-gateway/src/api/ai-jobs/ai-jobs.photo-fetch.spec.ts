import { EventEmitter } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { AiJobsController } from './ai-jobs.controller';

describe('AI photo stream', () => {
  const grant = () => ({ tenantId: 'tenant-a', cameraId: 'camera-a', subjectRef: 'subject-a', storageBindingId: 'binding-a',
    storageBindingRevision: 'revision-a', bucket: 'private-bucket', objectKey: 'tenants/tenant-a/forensics/uploads/subjects/subject-a/photo',
    version: 'generation-a', sha256: `sha256:${'a'.repeat(64)}`, contentType: 'image/png', byteLength: 4,
    leaseUntil: new Date(Date.now() + 30000).toISOString() });
  const lease = { installationRef: 'install-a', sessionEpoch: 1, leaseToken: 'lease-a', leaseEpoch: 1 };
  function response() {
    const chunks: Buffer[] = [], headers: Record<string, string> = {};
    const stream = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
    Object.assign(stream, { setHeader: (name: string, value: string) => { headers[name] = value; } });
    return { stream, chunks, headers };
  }
  it('streams only the authorized immutable generation with a no-store response', async () => {
    const jobs = { execute: jest.fn(async () => grant()) };
    const storage = { openStoredObjectRead: jest.fn(async () => ({ stream: Readable.from([Buffer.from([0, 128, 255, 65])]), statusCode: 200, contentLength: 4 })) };
    const controller = new AiJobsController(jobs as never, storage as never), req = new EventEmitter(), out = response();
    await controller.photo('task-a', lease, 'tenant-a', req as never, out.stream as never);
    expect(Buffer.concat(out.chunks)).toEqual(Buffer.from([0, 128, 255, 65]));
    expect(out.headers['Cache-Control']).toBe('no-store');
    expect(storage.openStoredObjectRead).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a',
      owner: 'forensics', version: 'generation-a', objectKey: grant().objectKey }), expect.objectContaining({ expectedSizeBytes: 4 }));
    expect(jobs.execute).toHaveBeenCalledWith('photo-fetch-authorize', lease, 'tenant-a', undefined, 'task-a');
  });
  it('rejects another tenant or expired lease without opening an object', async () => {
    const storage = { openStoredObjectRead: jest.fn() };
    for (const value of [{ ...grant(), tenantId: 'tenant-b' }, { ...grant(), leaseUntil: '2020-01-01T00:00:00.000Z' }]) {
      const controller = new AiJobsController({ execute: jest.fn(async () => value) } as never, storage as never);
      await expect(controller.photo('task-a', lease, 'tenant-a', new EventEmitter() as never, response().stream as never)).rejects.toThrow();
    }
    expect(storage.openStoredObjectRead).not.toHaveBeenCalled();
  });
  it('rejects an oversized stream', async () => {
    const controller = new AiJobsController({ execute: jest.fn(async () => grant()) } as never,
      { openStoredObjectRead: jest.fn(async () => ({ stream: Readable.from([Buffer.alloc(5)]), statusCode: 200, contentLength: 4 })) } as never);
    await expect(controller.photo('task-a', lease, 'tenant-a', new EventEmitter() as never, response().stream as never)).rejects.toThrow('exceeded');
  });
});
