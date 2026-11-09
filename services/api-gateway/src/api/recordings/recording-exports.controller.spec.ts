import { RecordingExportsController, RecordingExportRequestHttpSchema } from './recording-exports.controller';
const user = { sub: 'person', principalType: 'user' as const, authnMethod: 'bearer' as const, tenantId: 'tenant-a', roles: ['viewer'], permissions: [], raw: {} };
describe('explicit Recording export HTTP requests', () => {
  it('forwards exact selected UTC bounds and authenticated owner scope to the existing job authority', async () => {
    const recordings = { requestExport: jest.fn().mockResolvedValue({ id: 'job-a', status: 'queued' }) };
    const controller = new RecordingExportsController(recordings as never, {} as never);
    const input = { idempotencyKey: 'confirmation-a', selectedInterval: { from: 1000, to: 3000 } };
    await expect(controller.request({ id: 'recording-a' }, 'tenant-a', input, { user, ip: '192.0.2.1' } as never)).resolves.toEqual({ id: 'job-a', status: 'queued' });
    expect(recordings.requestExport).toHaveBeenCalledWith('recording-a', 'confirmation-a', 'tenant-a', user, '192.0.2.1', input.selectedInterval);
  });
  it('accepts whole-object requests but rejects inverted, oversized, empty and provider-forged request bodies', () => {
    expect(RecordingExportRequestHttpSchema.parse({ idempotencyKey: 'whole' })).toEqual({ idempotencyKey: 'whole' });
    for (const input of [{ idempotencyKey: '' }, { idempotencyKey: 'a', bucket: 'forged' },
      { idempotencyKey: 'a', selectedInterval: { from: 10, to: 9 } }, { idempotencyKey: 'a', selectedInterval: { from: 0, to: 900001 } }]) {
      expect(RecordingExportRequestHttpSchema.safeParse(input).success).toBe(false);
    }
  });
  it('rejects a different tenant or machine before any export request', () => {
    const recordings = { requestExport: jest.fn() }; const controller = new RecordingExportsController(recordings as never, {} as never);
    for (const current of [{ ...user, tenantId: 'other' }, { ...user, principalType: 'client' }, { ...user, principalType: 'device' },
      { ...user, authnMethod: 'service-client-mtls' }, { ...user, authnMethod: 'device-mtls' }]) {
      expect(() => controller.request({ id: 'recording-a' }, 'tenant-a', { idempotencyKey: 'a' }, { user: current } as never)).toThrow();
    }
    expect(recordings.requestExport).not.toHaveBeenCalled();
  });
  it('blocks machine status, download and HEAD before owner or byte-reader calls', () => {
    const recordings = { readExport: jest.fn() }; const content = { stream: jest.fn() };
    const controller = new RecordingExportsController(recordings as never, content as never);
    for (const current of [{ ...user, principalType: 'client' }, { ...user, principalType: 'device' }, { ...user, authnMethod: 'service-client-mtls' }]) {
      const request = { user: current } as never;
      expect(() => controller.status({ jobId: 'job-a' }, 'tenant-a', request)).toThrow();
      expect(() => controller.download({ jobId: 'job-a' }, 'tenant-a', request, {} as never)).toThrow();
      expect(() => controller.head({ jobId: 'job-a' }, 'tenant-a', request, {} as never)).toThrow();
    }
    expect(recordings.readExport).not.toHaveBeenCalled(); expect(content.stream).not.toHaveBeenCalled();
  });
  it('status and download retain the current principal and never mint a direct read URL', async () => {
    const recordings = { readExport: jest.fn().mockResolvedValue({ id: 'job-a', status: 'running' }) };
    const content = { stream: jest.fn().mockResolvedValue(undefined) }; const controller = new RecordingExportsController(recordings as never, content as never);
    const request = { user, ip: '192.0.2.1' }; const response = {};
    await controller.status({ jobId: 'job-a' }, 'tenant-a', request as never);
    expect(recordings.readExport).toHaveBeenCalledWith('job-a', 'tenant-a', user, '192.0.2.1');
    await controller.download({ jobId: 'job-a' }, 'tenant-a', request as never, response as never);
    expect(content.stream).toHaveBeenCalledWith({ tenantId: 'tenant-a', jobId: 'job-a', user, request, response, headOnly: false });
  });
});
