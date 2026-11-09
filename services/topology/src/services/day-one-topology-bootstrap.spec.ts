import {
  DayOneTopologyBootstrapService,
  buildDefaultPremiumCellTopologySeed,
  parseDayOneTopologySeed,
} from './day-one-topology-bootstrap';

describe('day-one topology bootstrap seed', () => {
  it('creates the premium-cell topology inventory contract', () => {
    const seed = buildDefaultPremiumCellTopologySeed('veyviz-prod');

    expect(seed.tenantId).toBe('veyviz-prod');
    expect(seed.site.id).toBe('full_screen_cinemas');
    expect(seed.agent.id).toBe('full_screen_cinemas_ground');
    expect(seed.cameras.map((camera) => camera.cameraId)).toEqual([
      'Gate-cam-01',
      'Gate-cam-02',
      'Gate-cam-03',
      'Gate-cam-04',
    ]);
    expect(seed.cameras.every((camera) => camera.permitted === true)).toBe(true);
    expect(seed.cameras.every((camera) => camera.lnprEnabled === true)).toBe(true);
    expect(seed.cameras.every((camera) => camera.streamPolicy.sdMode === 'on_demand')).toBe(true);
  });

  it('preserves an on_demand sdMode declared in a raw camera seed', () => {
    const seed = parseDayOneTopologySeed(
      JSON.stringify({
        tenantId: 'tenant-a',
        cameras: [
          { cameraId: 'Cam-01', streamPolicy: { sdMode: 'on_demand' } },
          { cameraId: 'Cam-02' },
        ],
      }),
    );

    expect(seed.cameras[0].streamPolicy.sdMode).toBe('on_demand');
    expect(seed.cameras[1].streamPolicy.sdMode).toBe('on_demand');
  });

  it('parses chart JSON while filling omitted defaults', () => {
    const seed = parseDayOneTopologySeed(
      JSON.stringify({
        tenantId: 'tenant-a',
        site: { name: 'Tenant A Mall' },
        agent: { id: 'agent-a' },
        cameras: [{ cameraId: 'Cam-01', name: 'Main gate' }],
      }),
    );

    expect(seed.tenantId).toBe('tenant-a');
    expect(seed.site).toMatchObject({ id: 'full_screen_cinemas', name: 'Tenant A Mall' });
    expect(seed.agent).toMatchObject({ id: 'agent-a', siteId: 'full_screen_cinemas' });
    expect(seed.cameras).toHaveLength(1);
    expect(seed.cameras[0]).toMatchObject({
      id: 'agent-a-Cam-01',
      agentId: 'agent-a',
      cameraId: 'Cam-01',
      siteId: 'full_screen_cinemas',
      permitted: true,
    });
  });
  it('refuses the unauthenticated bootstrap before any owner write',async()=>{
    const sites={upsert:jest.fn()},agents={create:jest.fn()},zones={upsert:jest.fn()},cameras={upsert:jest.fn()},runtime={requestRefresh:jest.fn()};
    const owner=new DayOneTopologyBootstrapService(sites as never,agents as never,zones as never,cameras as never,runtime as never);
    await expect(owner.applySeed(buildDefaultPremiumCellTopologySeed('tenant-a'))).rejects.toThrow('verified machine authority');
    expect(sites.upsert).not.toHaveBeenCalled();expect(agents.create).not.toHaveBeenCalled();expect(zones.upsert).not.toHaveBeenCalled();expect(cameras.upsert).not.toHaveBeenCalled();expect(runtime.requestRefresh).not.toHaveBeenCalled();
  });

  it('verifies an exactly matching seed without writing or requesting refresh',async()=>{
    const seed=buildDefaultPremiumCellTopologySeed('tenant-a');
    const sites={list:jest.fn().mockResolvedValue({data:[seed.site]}),upsert:jest.fn()},
      agents={list:jest.fn().mockResolvedValue({data:[seed.agent],meta:{count:1}}),create:jest.fn()},
      zones={list:jest.fn().mockResolvedValue(seed.zones),upsert:jest.fn()},
      cameras={list:jest.fn().mockResolvedValue({data:seed.cameras}),upsert:jest.fn()},runtime={requestRefresh:jest.fn()};
    const owner=new DayOneTopologyBootstrapService(sites as never,agents as never,zones as never,cameras as never,runtime as never);
    await expect(owner.applySeed(seed)).resolves.toMatchObject({tenantId:'tenant-a',verification:'existing_read_only'});
    expect(sites.upsert).not.toHaveBeenCalled();expect(agents.create).not.toHaveBeenCalled();expect(zones.upsert).not.toHaveBeenCalled();expect(cameras.upsert).not.toHaveBeenCalled();expect(runtime.requestRefresh).not.toHaveBeenCalled();
    cameras.list.mockResolvedValue({data:[{...seed.cameras[0],permitted:false},...seed.cameras.slice(1)]});
    await expect(owner.applySeed(seed)).rejects.toThrow('verified machine authority');
    expect(sites.upsert).not.toHaveBeenCalled();
  });

});
