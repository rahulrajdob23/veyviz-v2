import { TopologySyncService } from './topology-sync.service';

function createSortedLeanQuery<T>(value: T) {
  const exec = jest.fn().mockResolvedValue(value);
  const chain = {
    lean: jest.fn().mockReturnValue({ exec }),
    exec,
  };
  const limit = jest.fn().mockReturnValue(chain);
  const sort = jest.fn().mockReturnValue({
    limit,
    lean: chain.lean,
    exec,
  });
  return { sort, lean: chain.lean, exec, limit };
}

describe('TopologySyncService', () => {
  it('builds a joined snapshot without internal-only camera fields', async () => {
    const sites = createSortedLeanQuery([
      { id: 'site-1', tenantId: 'tenant-a', name: 'Mall East' },
    ]);
    const zones = createSortedLeanQuery([
      {
        id: 'zone-1',
        tenantId: 'tenant-a',
        floorId: 'agent-1',
        name: 'Entrance',
        bounds: { x: 0, y: 0, width: 0.5, height: 0.5, _id: 'mongo-subdoc' },
      },
    ]);
    const cameras = createSortedLeanQuery([
      {
        id: 'tenant-a-agent-1-cam-01',
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-01',
        siteId: 'site-1',
        zoneId: 'zone-1',
        name: 'Entrance Camera',
        permitted: true,
        labels: ['entry'],
        rtspUrl: 'rtsp://internal-secret',
        lnprEnabled: true,
        gateControlEnabled: false,
        lprFlowRole: 'entry',
        streamPolicy: {
          sdEnabled: true,
          aiHdEnabled: false,
          version: 7,
          updatedAt: 1713000000000,
        },
      },
    ]);
    const cameraCalibrations = createSortedLeanQuery([
      {
        id: 'tenant-a-agent-1-cam-01:calibration:v2',
        tenantId: 'tenant-a',
        registryId: 'tenant-a-agent-1-cam-01',
        cameraId: 'cam-01',
        agentId: 'agent-1',
        siteId: 'site-1',
        zoneId: 'zone-1',
        status: 'published',
        calibrationVersion: 2,
        schemaVersion: '1',
        frame: {
          streamVariant: 'hd_ai',
          width: 1920,
          height: 1080,
          rotationDegrees: 0,
          mirrored: false,
          rawStreamUrl: 'rtsp://must-not-leak',
          signedUrl: 'https://signed-url.example.test/frame',
          signedUrlExp: 1770000000,
          imageBase64: 'iVBORw0KGgo=',
        },
        entranceLines: [
          {
            id: 'line-main',
            enabled: true,
            lineType: 'entrance',
            enterFrom: 'left',
            points: [
              { x: 0.1, y: 0.5 },
              { x: 0.9, y: 0.5 },
            ],
          },
        ],
        perimeterPolygons: [],
        ignoreRegions: [],
        validationErrors: [],
        createdAt: new Date('2026-04-15T10:00:00.000Z'),
        updatedAt: new Date('2026-04-15T10:01:00.000Z'),
        publishedAt: new Date('2026-04-15T10:01:00.000Z'),
      },
    ]);
    const agents = createSortedLeanQuery([
      { id: 'agent-1', tenantId: 'tenant-a', siteId: 'site-1', name: 'Agent 1' },
    ]);
    const latestEvent = createSortedLeanQuery({
      seq: 1842,
    });

    const service = new TopologySyncService(
      { find: jest.fn().mockReturnValue(sites) } as any,
      { find: jest.fn().mockReturnValue(zones) } as any,
      { find: jest.fn().mockReturnValue(cameras) } as any,
      { find: jest.fn().mockReturnValue(cameraCalibrations) } as any,
      { find: jest.fn().mockReturnValue(agents) } as any,
      { findOne: jest.fn().mockReturnValue(latestEvent) } as any,
    );

    const result = await service.getSnapshot('tenant-a');

    expect(result).toEqual({
      data: {
        sites: [{ id: 'site-1', name: 'Mall East' }],
        zones: [
          {
            id: 'zone-1',
            floorId: 'agent-1',
            siteId: 'site-1',
            name: 'Entrance',
            bounds: { x: 0, y: 0, width: 0.5, height: 0.5 },
          },
        ],
        cameras: [
          {
            id: 'tenant-a-agent-1-cam-01',
            cameraId: 'cam-01',
            agentId: 'agent-1',
            siteId: 'site-1',
            zoneId: 'zone-1',
            name: 'Entrance Camera',
            permitted: true,
            labels: ['entry'],
            lnprEnabled: true,
            gateControlEnabled: false,
            lprFlowRole: 'entry',
            streamPolicy: {
              sdEnabled: true,
              aiHdEnabled: false,
              version: 7,
              updatedAt: 1713000000000,
            },
          },
        ],
        cameraCalibrations: [
          {
            id: 'tenant-a-agent-1-cam-01:calibration:v2',
            tenantId: 'tenant-a',
            registryId: 'tenant-a-agent-1-cam-01',
            cameraId: 'cam-01',
            agentId: 'agent-1',
            siteId: 'site-1',
            zoneId: 'zone-1',
            status: 'published',
            calibrationVersion: 2,
            schemaVersion: '1',
            frame: {
              streamVariant: 'hd_ai',
              width: 1920,
              height: 1080,
              rotationDegrees: 0,
              mirrored: false,
              crop: undefined,
              letterbox: undefined,
              capturedAt: undefined,
              frameHash: undefined,
            },
            entranceLines: [
              {
                id: 'line-main',
                enabled: true,
                lineType: 'entrance',
                enterFrom: 'left',
                points: [
                  { x: 0.1, y: 0.5 },
                  { x: 0.9, y: 0.5 },
                ],
              },
            ],
            perimeterPolygons: [],
            ignoreRegions: [],
            detectionGate: undefined,
            validationErrors: [],
            audit: {
              createdAt: '2026-04-15T10:00:00.000Z',
              createdBy: undefined,
              updatedAt: '2026-04-15T10:01:00.000Z',
              updatedBy: undefined,
              publishedAt: '2026-04-15T10:01:00.000Z',
              publishedBy: undefined,
              disabledAt: undefined,
              disabledBy: undefined,
              deletedAt: undefined,
              deletedBy: undefined,
              invalidatedAt: undefined,
              invalidatedBy: undefined,
              invalidatedReason: undefined,
            },
          },
        ],
        nextCursor: '1842',
      },
    });
    expect(result.data.cameras[0]).not.toHaveProperty('rtspUrl');
    expect(result.data.cameraCalibrations[0].frame).not.toHaveProperty('rawStreamUrl');
    expect(result.data.cameraCalibrations[0].frame).not.toHaveProperty('signedUrl');
    expect(result.data.cameraCalibrations[0].frame).not.toHaveProperty('signedUrlExp');
    expect(result.data.cameraCalibrations[0].frame).not.toHaveProperty('imageBase64');
    expect(JSON.stringify(result)).not.toContain('signed-url.example.test');
    expect(JSON.stringify(result)).not.toContain('iVBORw0KGgo=');
  });

  it('returns ordered topology changes after a cursor and filters by entity type', async () => {
    const eventQuery = createSortedLeanQuery([
      {
        seq: 1841,
        eventId: 'evt-1',
        type: 'topology.camera.upsert',
        entityType: 'camera',
        entityId: 'cam-01',
        occurredAt: new Date('2026-04-15T12:30:00.000Z'),
        schemaVersion: 1,
        entityVersion: 7,
        payload: {
          id: 'cam-01',
          cameraId: 'cam-01',
          agentId: 'agent-1',
          siteId: 'site-1',
          name: 'Entrance Camera',
          permitted: true,
          labels: ['entry'],
        },
      },
    ]);

    const service = new TopologySyncService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        find: jest.fn().mockReturnValue({
          sort: eventQuery.sort,
          limit: eventQuery.limit,
          lean: eventQuery.lean,
          exec: eventQuery.exec,
        }),
      } as any,
    );

    const result = await service.listChanges('tenant-a', '1840', 10, ['camera']);

    expect(result).toEqual({
      data: {
        changes: [
          {
            cursor: '1841',
            eventId: 'evt-1',
            type: 'topology.camera.upsert',
            entityType: 'camera',
            entityId: 'cam-01',
            occurredAt: '2026-04-15T12:30:00.000Z',
            schemaVersion: 1,
            entityVersion: 7,
            payload: {
              id: 'cam-01',
              cameraId: 'cam-01',
              agentId: 'agent-1',
              siteId: 'site-1',
              name: 'Entrance Camera',
              permitted: true,
              labels: ['entry'],
            },
            tombstone: undefined,
          },
        ],
        nextCursor: '1841',
      },
    });
  });

  it('returns camera calibration changes when filtered by entity type', async () => {
    const eventQuery = createSortedLeanQuery([
      {
        seq: 1842,
        eventId: 'evt-calibration-1',
        type: 'topology.cameraCalibration.upsert',
        entityType: 'cameraCalibration',
        entityId: 'cam-01:calibration:v1',
        occurredAt: new Date('2026-04-15T12:31:00.000Z'),
        schemaVersion: 1,
        entityVersion: 1,
        payload: {
          id: 'cam-01:calibration:v1',
          registryId: 'cam-01',
          cameraId: 'cam-01',
          status: 'published',
          calibrationVersion: 1,
        },
      },
    ]);

    const service = new TopologySyncService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        find: jest.fn().mockReturnValue({
          sort: eventQuery.sort,
          limit: eventQuery.limit,
          lean: eventQuery.lean,
          exec: eventQuery.exec,
        }),
      } as any,
    );

    const result = await service.listChanges('tenant-a', '1841', 10, ['cameraCalibration']);

    expect(result.data.changes).toEqual([
      expect.objectContaining({
        cursor: '1842',
        type: 'topology.cameraCalibration.upsert',
        entityType: 'cameraCalibration',
        entityVersion: 1,
      }),
    ]);
  });

  it('returns camera calibration tombstone changes when filtered by entity type', async () => {
    const eventQuery = createSortedLeanQuery([
      {
        seq: 1843,
        eventId: 'evt-calibration-delete-1',
        type: 'topology.cameraCalibration.delete',
        entityType: 'cameraCalibration',
        entityId: 'cam-01:calibration:v1',
        occurredAt: new Date('2026-04-15T12:32:00.000Z'),
        schemaVersion: 1,
        entityVersion: 1,
        tombstone: {
          id: 'cam-01:calibration:v1',
          registryId: 'cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 1,
          status: 'deleted',
        },
      },
    ]);

    const service = new TopologySyncService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        find: jest.fn().mockReturnValue({
          sort: eventQuery.sort,
          limit: eventQuery.limit,
          lean: eventQuery.lean,
          exec: eventQuery.exec,
        }),
      } as any,
    );

    const result = await service.listChanges('tenant-a', '1842', 10, ['cameraCalibration']);

    expect(result.data.changes).toEqual([
      expect.objectContaining({
        cursor: '1843',
        type: 'topology.cameraCalibration.delete',
        entityType: 'cameraCalibration',
        entityVersion: 1,
        tombstone: expect.objectContaining({
          id: 'cam-01:calibration:v1',
          status: 'deleted',
        }),
      }),
    ]);
  });

  it('returns cursor 0 when no topology sync events exist yet', async () => {
    const sites = createSortedLeanQuery([]);
    const zones = createSortedLeanQuery([]);
    const cameras = createSortedLeanQuery([]);
    const cameraCalibrations = createSortedLeanQuery([]);
    const agents = createSortedLeanQuery([]);
    const latestEvent = createSortedLeanQuery(null);

    const service = new TopologySyncService(
      { find: jest.fn().mockReturnValue(sites) } as any,
      { find: jest.fn().mockReturnValue(zones) } as any,
      { find: jest.fn().mockReturnValue(cameras) } as any,
      { find: jest.fn().mockReturnValue(cameraCalibrations) } as any,
      { find: jest.fn().mockReturnValue(agents) } as any,
      { findOne: jest.fn().mockReturnValue(latestEvent) } as any,
    );

    await expect(service.getSnapshot('tenant-a')).resolves.toEqual({
      data: {
        sites: [],
        zones: [],
        cameras: [],
        cameraCalibrations: [],
        nextCursor: '0',
      },
    });
  });
});
