import {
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
});
