import { createReportsServiceFixture } from './__fixtures__/reports-service.fixture';

describe('current report location authority', () => {
  const authority = () => ({
    siteIds: ['site-a', 'site-b'],
    cameraSites: new Map([['camera-a', 'site-a'], ['camera-b', 'site-b']]),
    cameras: new Map([
      ['camera-a', {agentId: 'floor-a', zoneId: 'zone-a'}],
      ['camera-b', {agentId: 'floor-b', zoneId: 'zone-b'}],
    ]),
  });
  const setup = () => {
    const service = createReportsServiceFixture().service as any;
    service.readSiteOwner = jest.fn(async (_owner: string, command: string) => command === 'agents.list'
      ? {data: [
        {id: 'floor-a', tenantId: 'tenant-1', siteId: 'site-a', name: 'Floor A'},
        {id: 'floor-b', tenantId: 'tenant-1', siteId: 'site-b', name: 'Floor B'},
        {id: 'unadmitted-floor', tenantId: 'tenant-1', siteId: 'site-a', name: 'Other camera floor'},
      ], meta: {page: 1, limit: 200}}
      : [
        {id: 'zone-a', tenantId: 'tenant-1', floorId: 'floor-a', name: 'Zone A'},
        {id: 'zone-b', tenantId: 'tenant-1', floorId: 'floor-b', name: 'Zone B'},
        {id: 'unadmitted-zone', tenantId: 'tenant-1', floorId: 'unadmitted-floor', name: 'Other camera zone'},
      ]);
    return service;
  };

  it('uses physical camera/site relationships for an aggregate, never a literal all owner site', async () => {
    const service = setup();
    const names = await service.readReportLocationNames('tenant-1', authority());
    expect([...names.floors]).toEqual([['floor-a', 'Floor A'], ['floor-b', 'Floor B']]);
    expect([...names.zones]).toEqual([['zone-a', 'Zone A'], ['zone-b', 'Zone B']]);
    expect(service.readSiteOwner.mock.calls[0][2]).toEqual({tenantId: 'tenant-1', query: {page: 1, limit: 200}});
  });

  it('retains a physical site filter for single-site reports', async () => {
    const service = setup();
    const scoped = authority();
    scoped.siteIds = ['site-a'];
    const names = await service.readReportLocationNames('tenant-1', scoped);
    expect([...names.floors]).toEqual([['floor-a', 'Floor A']]);
    expect([...names.zones]).toEqual([['zone-a', 'Zone A']]);
    expect(service.readSiteOwner.mock.calls[0][2].query.siteId).toBe('site-a');
  });

  it('names owner-confirmed historical zones without a current camera zone assignment', async () => {
    const service = setup();
    const scoped = authority();
    delete (scoped.cameras.get('camera-a') as {zoneId?: string}).zoneId;
    const original = service.readSiteOwner;
    service.readSiteOwner = jest.fn(async (...args: unknown[]) => {
      const reply = await original(...args);
      return args[1] === 'zones.list'
        ? [...reply, {id: 'historical-zone', tenantId: 'tenant-1', floorId: 'floor-a', name: 'Historical zone'}]
        : reply;
    });
    const names = await service.readReportLocationNames('tenant-1', scoped);
    expect([...names.zones]).toEqual([['zone-a', 'Zone A'], ['zone-b', 'Zone B'], ['historical-zone', 'Historical zone']]);
    expect(names.zones.has('unadmitted-zone')).toBe(false);
  });

  it.each(['foreign zone tenant', 'duplicate zone'])('refuses %s owner names', async variant => {
    const service = setup();
    const original = service.readSiteOwner;
    service.readSiteOwner = jest.fn(async (...args: unknown[]) => {
      const reply = await original(...args);
      if (args[1] === 'zones.list') {
        if (variant === 'foreign zone tenant') reply[0].tenantId = 'foreign';
        else reply.push({...reply[0]});
      }
      return reply;
    });
    const names = await service.readReportLocationNames('tenant-1', authority());
    expect([...names.floors]).toEqual([]);
    expect([...names.zones]).toEqual([]);
  });

  it.each(['foreign tenant', 'wrong physical site', 'wrong zone floor'])('refuses %s owner names', async variant => {
    const service = setup();
    const original = service.readSiteOwner;
    service.readSiteOwner = jest.fn(async (...args: unknown[]) => {
      const reply = await original(...args);
      if (args[1] === 'agents.list' && variant !== 'wrong zone floor') {
        reply.data[0][variant === 'foreign tenant' ? 'tenantId' : 'siteId'] = 'foreign';
      }
      if (args[1] === 'zones.list' && variant === 'wrong zone floor') reply[0].floorId = 'floor-b';
      return reply;
    });
    const names = await service.readReportLocationNames('tenant-1', authority());
    expect([...names.floors]).toEqual([]);
    expect([...names.zones]).toEqual([]);
  });
});
