import { readCameraStreamPolicy } from './camera-stream-policy';

describe('camera stream policy readback', () => {
  it('reads the authoritative canonical camera row from registry envelopes', () => {
    expect(
      readCameraStreamPolicy(
        { data: [{ id: 'tenant-site-agent-cam-01', streamPolicy: { aiHdEnabled: true } }] },
        'tenant-site-agent-cam-01',
      ),
    ).toEqual({ id: 'tenant-site-agent-cam-01', aiHdEnabled: true });
  });

  it('does not match a short camera id or invent missing policy state', () => {
    expect(
      readCameraStreamPolicy(
        { items: [{ id: 'tenant-site-agent-cam-01', cameraId: 'cam-01' }] },
        'cam-01',
      ),
    ).toBeNull();
  });
});
