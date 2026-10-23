import { AnalyticsQueriesService } from './analytics-queries.service';

describe('Analytics selected site owner scope', () => {
  const cameras = [{ id: 'a-cam', cameraId: 'a-local', siteId: 'a' }, { id: 'b-cam', cameraId: 'b-local', siteId: 'b' }];
  const setup = () => {
    const find = jest.fn().mockReturnValue({ select: () => ({ lean: async () => [] }) });
    const cameraFind = jest.fn().mockReturnValue({ select: () => ({ lean: async () => cameras }) });
    const service = new AnalyticsQueriesService({ find } as never, {} as never, {} as never, {} as never,
      { find: cameraFind } as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { service, find, cameraFind };
  };
  it.each(['a', 'b'])('uses canonical plus legacy camera keys for site %s before querying', async (siteId) => {
    const { service, find, cameraFind } = setup();
    await service.getGlobalKpis('t', undefined, ['a-cam', 'b-cam'], siteId);
    expect(cameraFind).toHaveBeenCalledWith({ tenantId: 't' });
    expect(find).toHaveBeenCalledWith({ tenantId: 't', type: 'perimeter', cameraId: { $in: [siteId + '-cam', siteId + '-local'] } });
  });
  it.each([[], undefined, ['b-cam']])('does not broaden an empty/foreign-site camera grant', async (grants) => {
    const { service, find } = setup();
    await service.getGlobalKpis('t', undefined, grants, 'a');
    expect(find).toHaveBeenCalledWith({ tenantId: 't', type: 'perimeter', cameraId: { $in: [] } });
  });
});
