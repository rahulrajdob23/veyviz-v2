import { projectAlert, projectCamera, responseRows } from './projection';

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

  it('rejects malformed typed owner fields instead of guessing them', () => {
    expect(() => projectCamera({ tenantId: 'tenant-a', id: 42, name: 'Lobby' })).toThrow();
    expect(() =>
      projectAlert({ tenantId: 'tenant-a', id: 'alert-1', cameraId: ['camera-1'] }),
    ).toThrow();
  });

  it('projects explicit alert identity and media relationships', () => {
    expect(
      projectAlert({
        tenantId: 'tenant-a',
        id: 'alert-1',
        cameraId: 'camera-1',
        type: 'intrusion',
        severity: 'high',
        status: 'open',
        ts: 1780000000000,
        previewObjectRef: 'private/alert-1.jpg',
      }),
    ).toMatchObject({
      tenantId: 'tenant-a',
      id: 'alert-1',
      cameraId: 'camera-1',
      category: 'intrusion',
      occurredAt: new Date(1780000000000).toISOString(),
      hasPreview: true,
      hasClip: false,
    });
  });

  it('rejects wrong-tenant owner rows before projection', () => {
    expect(() =>
      responseRows(
        {
          data: [{ tenantId: 'tenant-b', id: 'site-floor-camera-1', status: 'online' }],
        },
        'tenant-a',
      ),
    ).toThrow('mobile_owner_tenant_mismatch');
  });
});
