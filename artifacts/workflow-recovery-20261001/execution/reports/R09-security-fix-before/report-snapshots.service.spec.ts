import { ReportSnapshotsService } from './report-snapshots.service';

it('history reads only the latest bounded tenant artifacts in stable order', async () => {
  const exec = jest.fn().mockResolvedValue([]);
  const lean = jest.fn().mockReturnValue({exec});
  const limit = jest.fn().mockReturnValue({lean});
  const sort = jest.fn().mockReturnValue({limit});
  const find = jest.fn().mockReturnValue({sort});
  const service = new ReportSnapshotsService({find} as never);
  expect(await service.listArtifacts('tenant-a')).toEqual([]);
  expect(find).toHaveBeenCalledWith({tenantId: 'tenant-a', artifact: {$exists: true}});
  expect(sort).toHaveBeenCalledWith({frozenAt: -1, _id: -1});
  expect(limit).toHaveBeenCalledWith(50);
});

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

it('preserves a pre-upgrade frozen relative run while keeping absolute scope checks strict', async () => {
  const scope = { site: 'site-a', windowMs: 60_000, locale: 'en', timezone: 'UTC' };
  const run = 'RPT-tenanta-IDEM-0123456789abcdef01234567';
  const row = { tenantId: 'tenant-a', reportRunId: run,
    scope: JSON.stringify({ ...scope, from: 1_000_000, to: 1_060_000 }), snapshot: { incidents: 2 } };
  const service = new ReportSnapshotsService({
    findOne: () => ({ lean: () => ({ exec: async () => row }) }),
  } as never);
  expect(await service.read('tenant-a', run, JSON.stringify({ ...scope, mode: 'relative' }))).toBe(row);
  for (const mismatch of [{ site: 'site-b' }, { windowMs: 30_000 }, { locale: 'ar' }, { timezone: 'Asia/Kolkata' }]) {
    await expect(service.read('tenant-a', run, JSON.stringify({ ...scope, ...mismatch, mode: 'relative' })))
      .rejects.toThrow('different report scope');
  }
  await expect(service.read('tenant-a', run, JSON.stringify({ ...scope, from: 2_000_000, to: 2_060_000 })))
    .rejects.toThrow('different report scope');
  await expect(service.read('tenant-a', 'scheduled-run', JSON.stringify({...scope, mode:'relative'})))
    .rejects.toThrow('different report scope');
  for (const invalid of [
    {...scope, from: 1_000_000, to: 1_060_001}, {...scope, from: '1000000', to: 1_060_000},
    {...scope, from: 1_000_000, to: 1_060_000, extra:true}, {...scope, from: 1_000_000, to: 1_060_000, mode:'absolute'},
    {...scope, from: Number.MAX_SAFE_INTEGER + 1, to: Number.MAX_SAFE_INTEGER + 60_001},
  ]) {
    row.scope = JSON.stringify(invalid);
    await expect(service.read('tenant-a', run, JSON.stringify({...scope, mode:'relative'})))
      .rejects.toThrow('different report scope');
  }
  row.scope = JSON.stringify({...scope, from:1_000_000, to:1_060_000});
  await expect(service.read('tenant-a', run, JSON.stringify({...scope, mode:'other'})))
    .rejects.toThrow('different report scope');
  await expect(service.read('tenant-a', run, JSON.stringify({...scope, mode:'relative', from:2_000_000})))
    .rejects.toThrow('different report scope');
});
