import { projectCamera, responseRows } from './projection';

describe('truthful mobile camera projection', () => {
  it('preserves an unrecognized owner state as unknown', () => {
    expect(
      projectCamera({
        tenantId: 'tenant-a',
        id: 'site-floor-camera-1',
        cameraId: 'camera-1',
        status: 'owner_state_not_mapped',
      }),
    ).toMatchObject({ id: 'site-floor-camera-1', status: 'unknown' });
  });

  it('does not promote an edge-local short cameraId to canonical identity', () => {
    expect(
      projectCamera({ tenantId: 'tenant-a', cameraId: 'camera-1', status: 'online' }).id,
    ).toBeUndefined();
  });

  it('rejects wrong-tenant owner rows before projection', () => {
    expect(() =>
      responseRows(
        {
          data: [
            { tenantId: 'tenant-b', id: 'site-floor-camera-1', status: 'online' },
          ],
        },
        'tenant-a',
      ),
    ).toThrow('mobile_owner_tenant_mismatch');
  });
});
