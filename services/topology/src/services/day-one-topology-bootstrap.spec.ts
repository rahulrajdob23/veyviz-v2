import {
  buildDefaultPremiumCellTopologySeed,
  parseDayOneTopologySeed,
} from './day-one-topology-bootstrap';

describe('day-one topology bootstrap seed', () => {
  it('creates the premium-cell production camera/device contract used by live proof', () => {
    const seed = buildDefaultPremiumCellTopologySeed('veyviz-prod');

    expect(seed.tenantId).toBe('veyviz-prod');
    expect(seed.site.id).toBe('full_screen_cinemas');
    expect(seed.agent.id).toBe('full_screen_cinemas_ground');
    expect(seed.device.deviceId).toBe('rpi-studio');
    expect(seed.deviceCameraMappings).toEqual([
      { agentId: 'full_screen_cinemas_ground', cameraId: 'Gate-cam-01', siteId: 'full_screen_cinemas' },
      { agentId: 'full_screen_cinemas_ground', cameraId: 'Gate-cam-02', siteId: 'full_screen_cinemas' },
      { agentId: 'full_screen_cinemas_ground', cameraId: 'Gate-cam-03', siteId: 'full_screen_cinemas' },
      { agentId: 'full_screen_cinemas_ground', cameraId: 'Gate-cam-04', siteId: 'full_screen_cinemas' },
    ]);
    expect(seed.cameras.map((camera) => camera.cameraId)).toEqual([
      'Gate-cam-01',
      'Gate-cam-02',
      'Gate-cam-03',
      'Gate-cam-04',
    ]);
    expect(seed.cameras.every((camera) => camera.permitted === true)).toBe(true);
    expect(seed.cameras.every((camera) => camera.lnprEnabled === true)).toBe(true);
    expect(seed.liveStates.every((state) => state.status === 'online')).toBe(true);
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
    expect(seed.device.deviceId).toBe('rpi-studio');
    expect(seed.cameras).toHaveLength(1);
    expect(seed.cameras[0]).toMatchObject({
      id: 'agent-a-Cam-01',
      agentId: 'agent-a',
      cameraId: 'Cam-01',
      siteId: 'full_screen_cinemas',
      permitted: true,
    });
    expect(seed.deviceCameraMappings).toEqual([
      { agentId: 'agent-a', cameraId: 'Cam-01', siteId: 'full_screen_cinemas' },
    ]);
  });
});
