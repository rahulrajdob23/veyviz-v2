import {
  projectAlert,
  projectCamera,
  projectLprVisit,
  projectSite,
  responseRows,
} from './projection';

describe('LPR visit snapshot media path', () => {
  const entrySnapshotUrl = (snapshot: Record<string, unknown>) => {
    const visit = projectLprVisit(
      { id: 'visit-1', cameraId: 'cam-1', plateText: 'KA01AB1234', entrySnapshot: snapshot },
      true,
      true,
    ) as { entrySnapshot?: { snapshotUrl?: string } };
    return visit.entrySnapshot?.snapshotUrl;
  };

  it('offers the plates media proxy for an owner-stored snapshot', () => {
    expect(
      entrySnapshotUrl({
        tag: 'entry',
        occurredAt: '2026-07-17T01:02:03.000Z',
        media: { state: 'available' },
      }),
    ).toBe('/api/mobile/v1/plates/visit-1/snapshot?kind=entry');
  });

  it('leaves alert-owned evidence on the alert route', () => {
    expect(
      entrySnapshotUrl({
        tag: 'entry',
        occurredAt: '2026-07-17T01:02:03.000Z',
        relationRefs: { alertRef: 'alert-1' },
        media: { state: 'available', owner: 'alerts', ref: 'alert-1' },
      }),
    ).toBeUndefined();
  });

  it('offers no path when the owner reports no snapshot evidence', () => {
    expect(
      entrySnapshotUrl({
        tag: 'entry',
        occurredAt: '2026-07-17T01:02:03.000Z',
        media: { state: 'missing' },
      }),
    ).toBeUndefined();
  });
});

describe('projectSite timezone', () => {
  it('carries a site timezone through when the owner has one', () => {
    expect(projectSite({ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' })).toMatchObject({
      id: 'site-a',
      timezone: 'Asia/Kolkata',
    });
  });

  it('accepts the camelCase spelling an owner may use', () => {
    expect(projectSite({ id: 'site-a', name: 'Site A', timeZone: 'Europe/London' })).toMatchObject({
      timezone: 'Europe/London',
    });
  });

  it('omits the field entirely when the site has none', () => {
    expect(projectSite({ id: 'site-a', name: 'Site A' }).timezone).toBeUndefined();
  });
});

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
