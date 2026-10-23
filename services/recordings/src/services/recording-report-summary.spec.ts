import { RecordingsService } from './recordings.service';

describe('Recordings report interval facts (substituted index/storage)', () => {
  const scope = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['resource-a'], from: 100, to: 200 };
  const row = (tStart: number, tEnd: number, key: string) => ({ tenantId: 'tenant-a', siteId: 'site-a',
    identityVersion: 1 as number | undefined, cameraId: 'resource-a', id: key, tStart, tEnd, storageBucket: 'bucket', vaultKey: `tenants/tenant-a/${key}` });
  function service(rows: ReturnType<typeof row>[], inspectObjectAvailability: jest.Mock) {
    const query = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
      maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(rows) };
    const find = jest.fn().mockReturnValue(query);
    return { owner: new RecordingsService({ find } as never, {} as never, { inspectObjectAvailability } as never), find };
  }
  it('excludes historical unverified identities before probes and keeps an empty verified summary partial', async () => {
    const inspect = jest.fn();
    const { owner, find } = service([{ ...row(100, 200, 'legacy'), identityVersion: undefined }], inspect);
    const result = await owner.summarizeReportScope(scope, ['resource-a'], { 'resource-a': 'resource-a' });
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ identityVersion: 1 }));
    expect(inspect).not.toHaveBeenCalled();
    expect(result.indexed.segments).toBe(0);
    expect(result.indexed.completeness).toBe('partial');
    expect(result.indexed.reason).toContain('Historical unverified identities excluded');
    const empty = await owner.summarizeReportScope({ ...scope, cameraIds: [] }, [], {});
    expect(empty.indexed.completeness).toBe('partial');
    expect(empty.indexed.reason).toContain('Historical unverified identities excluded');
  });
  it('clips and unions intervals; pointers alone cannot establish availability or playback', async () => {
    const inspect = jest.fn(async (_bucket: string, key: string) => key.endsWith('/a') || key.endsWith('/c') ? 'available' : 'unknown');
    const { owner, find } = service([row(90, 130, 'a'), row(120, 160, 'b'), row(180, 220, 'c'), row(90, 130, 'a')], inspect);
    const result = await owner.summarizeReportScope(scope, ['resource-a'], { 'resource-a': 'resource-a' });
    expect(find).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a', cameraId: { $in: ['resource-a'] }, identityVersion: 1, tStart: { $lt: 200 }, tEnd: { $gt: 100 } });
    expect(result.indexed.cameras).toEqual([{ cameraId: 'resource-a', durationMs: 80, gapsMs: 20 }]);
    expect(result.mediaAvailable.cameras).toEqual([{ cameraId: 'resource-a', durationMs: 50, gapsMs: 50 }]);
    expect(result.mediaAvailable.unknownSegments).toBe(1);
    expect(result.playback.completeness).toBe('unavailable');
    expect(result.indexed.dataThrough).toBeNull();
    expect(JSON.stringify(result)).not.toMatch(/vaultKey|storageBucket|tenants\/tenant-a/);
  });
  it('bounds availability probes and keeps failures unknown', async () => {
    const inspect = jest.fn().mockRejectedValue(new Error('storage permission denied'));
    const { owner } = service(Array.from({ length: 23 }, (_, i) => row(100, 200, `r-${i}`)), inspect);
    const result = await owner.summarizeReportScope(scope, ['resource-a'], { 'resource-a': 'resource-a' });
    expect(inspect).toHaveBeenCalledTimes(20);
    expect(result.indexed.cameras[0].durationMs).toBe(100);
    expect(result.mediaAvailable.confirmedSegments).toBe(0);
    expect(result.mediaAvailable.missingSegments).toBe(0);
    expect(result.mediaAvailable.unknownSegments).toBe(23);
    expect(result.mediaAvailable.completeness).toBe('partial');
  });
});
