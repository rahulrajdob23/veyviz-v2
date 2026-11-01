import { ReportIncidentProjectionWorker } from './report-incident-projection.worker';

function harness(input: { caughtUp: boolean; baseline?: boolean }) {
  const claim = { tenantId: 'tenant-a', refreshVersion: 4 };
  const cursor = { tenantId: 'tenant-a', generationId: input.baseline === false ? undefined : 'generation-1',
    baselineComplete: input.baseline !== false, resetRequired: false,
    sourceContractVersion: 'alerts.incidents.changes.page.v2' };
  const cursors = {
    findOneAndUpdate: jest.fn(() => ({ lean: () => ({ exec: async () => claim }) })),
    findOne: jest.fn(() => ({ lean: () => ({ exec: async () => cursor }) })),
    updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
  };
  const projection = { advanceChanges: jest.fn(async () => input.caughtUp) };
  const worker = new ReportIncidentProjectionWorker(cursors as never, projection as never, {} as never);
  return { worker, cursors, projection };
}

describe('ReportIncidentProjectionWorker', () => {
  it('claims only requested tenants and releases a completed pass with its request and lease fences', async () => {
    const h = harness({ caughtUp: true });
    expect(await h.worker.processOnce()).toBe(true);
    expect(h.cursors.findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ refreshRequested: true }),
      expect.anything(), expect.anything());
    expect(h.projection.advanceChanges).toHaveBeenCalledTimes(1);
    expect(h.cursors.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', refreshVersion: 4,
      refreshLeaseToken: expect.any(String) }), expect.objectContaining({ $set: { refreshRequested: false, refreshState: 'caught_up' } }));
  });

  it('runs one pinned snapshot page when recovery is required and the owner supports it', async () => {
    const h = harness({ caughtUp: false, baseline: false });
    const owner = { readSnapshotPage: jest.fn() };
    const projection = { advanceChanges: jest.fn(), advanceSnapshot: jest.fn(async () => false) };
    const worker = new ReportIncidentProjectionWorker(h.cursors as never, projection as never, owner as never);
    await worker.processOnce();
    expect(projection.advanceSnapshot).toHaveBeenCalledWith('tenant-a', owner, expect.any(String));
    expect(projection.advanceChanges).not.toHaveBeenCalled();
    expect(h.cursors.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      $set: expect.objectContaining({ refreshRequested: true, refreshState: 'pending' }),
    }));
  });

  it('keeps a bounded incomplete pass queued and distinguishes an unavailable baseline', async () => {
    const h = harness({ caughtUp: false });
    await h.worker.processOnce();
    expect(h.cursors.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      $set: expect.objectContaining({ refreshRequested: true, refreshState: 'pending' }),
    }));
    const missing = harness({ caughtUp: false, baseline: false });
    await missing.worker.processOnce();
    expect(missing.cursors.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      $set: { refreshRequested: false, refreshState: 'snapshot_required' },
    }));
  });
});
