import { CameraRegisterSchema } from './common';

describe('camera registration updates', () => {
  const camera = { agentId: 'floor-a', cameraId: 'cam-1', siteId: 'site-a', name: 'Camera',
    health: { status: 'healthy' }, rtspUrl: 'rtsp://camera.test/live' };

  it('does not turn omitted update values into new defaults', () => {
    const parsed = JSON.parse(JSON.stringify(CameraRegisterSchema.parse(camera)));
    expect(parsed).not.toHaveProperty('labels');
    expect(parsed).not.toHaveProperty('permitted');
    expect(parsed).not.toHaveProperty('zoneId');
  });

  it.each([null, 'zone-a'])('keeps explicit zone selection %p on the wire', (zoneId) => {
    expect(CameraRegisterSchema.parse({ ...camera, zoneId, labels: [], permitted: false }))
      .toMatchObject({ zoneId, labels: [], permitted: false });
  });

  it('rejects an empty zone identifier rather than treating it as clearing', () => {
    expect(() => CameraRegisterSchema.parse({ ...camera, zoneId: '' })).toThrow();
  });
});
