import { RecordingSiteWriteBarrierService } from './recording-site-write-barrier.service';

describe('Recordings owner site write barrier', () => {
  const fixture = (archived = false, uploadsExpireAt = 0) => {
    const session = { withTransaction: jest.fn(async (write) => write()), endSession: jest.fn() };
    const model = { db: { startSession: jest.fn().mockResolvedValue(session) },
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      updateMany: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      exists: jest.fn().mockResolvedValue(null),
      deleteMany: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ deletedCount: 2 }) }),
      findOneAndUpdate: jest.fn().mockImplementation((filter) => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(
        filter.archived === false && archived ? null : { archived, uploadsExpireAt },
      ) }) })),
    };
    const authorizer = { assertTenantWriteAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
    return { service: new RecordingSiteWriteBarrierService(model as never, authorizer as never), model, session, authorizer };
  };

  it('reads the exact site capability deadline without changing lifecycle or clearing reservations', async () => {
    const f = fixture(); f.model.exists.mockResolvedValueOnce({ _id: 'present' } as never);
    await expect(f.service.hasOutstandingUploadCapability('tenant-a', 'site-a', 123)).resolves.toBe(true);
    expect(f.model.exists).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a', uploadsExpireAt: { $gt: 123 } });
    expect(f.model.updateOne).not.toHaveBeenCalled(); expect(f.model.deleteMany).not.toHaveBeenCalled();
  });

  it('serializes a tenant/site write and always releases its owner session', async () => {
    const f = fixture(); const write = jest.fn().mockResolvedValue('saved');
    await expect(f.service.withActiveWrite('tenant-a', 'site-a', write)).resolves.toBe('saved');
    expect(write).toHaveBeenCalledWith(f.session);
    expect(f.model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: JSON.stringify(['tenant-a', 'site-a']), tenantId: 'tenant-a', siteId: 'site-a', archived: false },
      { $inc: { activityVersion: 1 } }, { new: true, session: f.session },
    );
    expect(f.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('refuses a stale preflight after archive without running the write', async () => {
    const f = fixture(true); const write = jest.fn();
    await expect(f.service.withActiveWrite('tenant-a', 'site-a', write)).rejects.toMatchObject({ status: 403 });
    expect(write).not.toHaveBeenCalled(); expect(f.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('fails closed when owner transactions are unavailable', async () => {
    const f = fixture(); const write = jest.fn();
    f.session.withTransaction.mockRejectedValueOnce(new Error('transactions unavailable'));
    await expect(f.service.withActiveWrite('tenant-a', 'site-a', write)).rejects.toThrow('transactions unavailable');
    expect(write).not.toHaveBeenCalled(); expect(f.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('retains absolute expiry, refuses expiry extension and reports pending until it passes', async () => {
    const now = Date.now(); const f = fixture(false, now + 60_000);
    await f.service.reserveUpload('tenant-a', 'site-a', now + 60_000);
    expect(f.model.updateOne).toHaveBeenLastCalledWith(
      { _id: JSON.stringify(['tenant-a', 'site-a']), tenantId: 'tenant-a', siteId: 'site-a' },
      { $max: { uploadsExpireAt: now + 60_000 } }, { session: f.session },
    );
    await expect(f.service.archive('tenant-a', 'site-a')).resolves.toEqual({ tenantId: 'tenant-a', siteId: 'site-a', state: 'pending', uploadsExpireAt: now + 60_000 });
    await expect(f.service.reserveUpload('tenant-a', 'site-a', now + 901_000)).rejects.toMatchObject({ status: 400 });
    await expect(fixture(true, now - 1).service.archive('tenant-a', 'site-a')).resolves.toMatchObject({ state: 'applied' });
  });

  it('rejects missing or noncanonical scope before any owner mutation', async () => {
    const f = fixture();
    await expect(f.service.archive('tenant-a', '')).rejects.toMatchObject({ status: 400 });
    await expect(f.service.archive(' tenant-a ', 'site-a')).rejects.toMatchObject({ status: 400 });
    expect(f.model.updateOne).not.toHaveBeenCalled();
  });
  it('fences tenant and site writes, waits for issued upload expiry and preserves barriers while pending', async () => {
    const f = fixture();
    f.model.exists.mockResolvedValueOnce({ uploadsExpireAt: Date.now() + 60_000 } as never);
    await expect(f.service.beginTenantPurge('tenant-a', 'purge-a')).rejects.toThrow('drain pending');
    expect(f.authorizer.assertPurgeAllowed).toHaveBeenCalledWith('tenant-a', 'purge-a');
    expect(f.model.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', siteId: '__tenant_write_fence__' }),
      expect.objectContaining({ $set: { archived: true } }), expect.any(Object));
    expect(f.model.deleteMany).not.toHaveBeenCalled();
  });
  it('refuses lifecycle denial before writes and rechecks it before committing a transaction', async () => {
    const f = fixture();
    f.authorizer.assertTenantWriteAllowed.mockRejectedValueOnce(new Error('tenant deleted'));
    const write = jest.fn();
    await expect(f.service.withActiveWrite('tenant-a', 'site-a', write)).rejects.toThrow('tenant deleted');
    expect(f.model.updateOne).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
  it('removes only drained archived tenant barriers after current purge authorization', async () => {
    const f = fixture();
    expect(await f.service.finishTenantPurge('tenant-a', 'purge-a')).toBe(2);
    expect(f.model.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant-a', archived: true, uploadsExpireAt: { $lte: expect.any(Number) } });
    expect(f.authorizer.assertPurgeAllowed).toHaveBeenCalledTimes(2);
  });
});
