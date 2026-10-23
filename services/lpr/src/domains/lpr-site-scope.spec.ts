import { of } from 'rxjs';
import { LprReadService } from './lpr-read.service';

describe('LPR selected site owner queries', () => {
  const setup = () => {
    const countDocuments = jest.fn().mockResolvedValue(0);
    const find = jest.fn().mockReturnValue({ sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) });
    const aggregate = jest.fn().mockResolvedValue([]);
    const model = { countDocuments, find, aggregate };
    const upsertProjection = jest.fn().mockResolvedValue({ acknowledged: true });
    const send = jest.fn(({ cmd }) => of(cmd === 'sites.list'
      ? { data: [{ tenantId: 't', id: 'a' }, { tenantId: 't', id: 'b' }] }
      : { data: [
        { tenantId: 't', id: 'a-cam', cameraId: 'a-local', siteId: 'a' },
        { tenantId: 't', id: 'b-cam', cameraId: 'b-local', siteId: 'b' },
      ], meta: { page: 1, limit: 200 } }));
    const service = new LprReadService(model as never, model as never, model as never, model as never,
      { upsertProjection } as never, {} as never, {} as never, { send } as never);
    return { service, countDocuments, find, aggregate, send, upsertProjection };
  };
  it.each(['a', 'b'])('applies site %s before page/count/stats and includes only proved legacy aliases', async (siteId) => {
    const { service, countDocuments, find, aggregate } = setup();
    const input = { tenantId: 't', siteId, allowedCameraIds: ['a-cam', 'b-cam'], page: '2', limit: '1' };
    await service.getLnprEvents(input); await service.getLnprStats(input); await service.getLprVisitSessions(input);
    const expected = { tenantId: 't', cameraId: { $in: [siteId + '-cam', siteId + '-local'] },
      $or: [{ siteId }, { siteId: { $exists: false } }, { siteId: null }] };
    expect(countDocuments).toHaveBeenCalledWith(expected); expect(find).toHaveBeenCalledWith(expected);
    expect(aggregate.mock.calls[0][0][0].$match).toEqual(expected);
  });
  it.each([[], undefined, ['b-cam']])('returns empty rather than querying the wrong site for missing/limited grants', async (allowedCameraIds) => {
    const { service, find, countDocuments, aggregate } = setup();
    const input = { tenantId: 't', siteId: 'a', allowedCameraIds };
    expect((await service.getLnprEvents(input)).meta.total).toBe(0);
    expect((await service.getLnprStats(input)).totalDetections).toBe(0);
    expect((await service.getLprVisitSummary(input)).totalVisits).toBe(0);
    expect(find).not.toHaveBeenCalled(); expect(countDocuments).not.toHaveBeenCalled(); expect(aggregate).not.toHaveBeenCalled();
  });
  it('separates summary projection cursors by canonical site identity', async () => {
    const { service, aggregate, upsertProjection } = setup();
    for (const siteId of ['a', 'b']) await service.getLprVisitSummary({ tenantId: 't', siteId, allowedCameraIds: ['a-cam', 'b-cam'] });
    expect(aggregate.mock.calls[0][0][0].$match.cameraId).toEqual({ $in: ['a-cam', 'a-local'] });
    expect(upsertProjection.mock.calls[0][0].sourceCursor).toContain('site=a|');
    expect(upsertProjection.mock.calls[1][0].sourceCursor).toContain('site=b|');
  });
});
