import { ReportSnapshotsService } from './report-snapshots.service';

it('freezes one tenant-scoped fact set, rejects key reuse, and propagates persistence failures', async () => {
  const rows = new Map<string, Record<string, unknown>>();
  const key = (q: { tenantId: string; reportRunId: string }) => `${q.tenantId}:${q.reportRunId}`;
  const model = {
    createIndexes: jest.fn(async () => undefined),
    findOne: jest.fn((q) => ({ lean: () => ({ exec: async () => rows.get(key(q)) ?? null }) })),
    updateOne: jest.fn((q, update) => ({
      exec: async () => {
        if (!rows.has(key(q))) rows.set(key(q), structuredClone(update.$setOnInsert));
      },
    })),
  };
  const service = new ReportSnapshotsService(model as never);
  const first = await service.freeze('tenant-a', 'run-1', 'site-a:hour', { incidents: 2 });
  const retry = await service.freeze('tenant-a', 'run-1', 'site-a:hour', { incidents: 9 });
  expect(retry.snapshot).toEqual(first.snapshot);
  expect(await service.read('tenant-b', 'run-1', 'site-a:hour')).toBeNull();
  await expect(service.read('tenant-a', 'run-1', 'site-b:hour')).rejects.toThrow(
    'different report scope',
  );
  model.updateOne.mockImplementationOnce(() => ({
    exec: async () => {
      throw new Error('store down');
    },
  }));
  await expect(service.freeze('tenant-a', 'run-2', 'site-a:hour', {})).rejects.toThrow(
    'store down',
  );
});
