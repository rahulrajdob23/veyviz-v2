import { RecordingSiteWriteBarrierService } from './recording-site-write-barrier.service';

describe('Recordings owner site write barrier', () => {
  const fixture = (archived = false, uploadsExpireAt = 0) => {
    const session = { withTransaction: jest.fn(async (write) => write()), endSession: jest.fn() };
    const model = { db: { startSession: jest.fn().mockResolvedValue(session) },
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      findOneAndUpdate: jest.fn().mockImplementation((filter) => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(
        filter.archived === false && archived ? null : { archived, uploadsExpireAt },
      ) }) })),
    };
    return { service: new RecordingSiteWriteBarrierService(model as never), model, session };
  };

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
});
