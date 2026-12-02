import { TopologySyncService } from './topology-sync.service';
import type { MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';

const session = {
  withTransaction: jest.fn(async (operation: () => unknown) => operation()),
  endSession: jest.fn().mockResolvedValue(undefined),
};
const db = { startSession: jest.fn().mockResolvedValue(session) };

function createSortedLeanQuery<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

function issuedSnapshotFixture() {
  const fixture = require('../../../../artifacts/workflow-recovery-20261001/execution/drawing/D07-retained-compiled-fixture.json');
  const projection = { ...fixture.projection, projectionSeq: fixture.projection.projectionSeq + 1 };
  const calibration = {
    ...fixture.calibration,
    ...fixture.calibration.audit,
    measurementConfigProjection: fixture.projection,
  };
  const rows = [{ tenantId: projection.tenantId, registryId: projection.registryId,
    calibrationVersion: projection.calibrationVersion, projectionSeq: projection.projectionSeq, projection }];
  const aggregateQuery = createSortedLeanQuery(rows);
  const projectionModel = { aggregate: jest.fn().mockReturnValue(aggregateQuery) };
  const camera = { id: calibration.registryId, tenantId: calibration.tenantId, cameraId: calibration.cameraId,
    agentId: calibration.agentId, siteId: calibration.siteId, name: 'Existing camera' };
  const service = new TopologySyncService(
    { find: () => createSortedLeanQuery([]) } as never,
    { find: () => createSortedLeanQuery([]) } as never,
    { find: () => createSortedLeanQuery([camera]) } as never,
    { find: () => createSortedLeanQuery([calibration]) } as never,
    { find: () => createSortedLeanQuery([]) } as never,
    { db, findOne: () => createSortedLeanQuery({ seq: 42 }) } as never,
    { find: () => createSortedLeanQuery([]) } as never,
    projectionModel as never,
  );
  return { service, fixture, projection, calibration, camera, rows, projectionModel, aggregateQuery };
}

function snapshotProjection(snapshot: Awaited<ReturnType<TopologySyncService['getSnapshot']>>) {
  return (snapshot.data.cameraCalibrations[0] as { measurementConfigProjection?: MeasurementConfigProjectionV2 })
    .measurementConfigProjection;
}

describe('managed projection readiness context', () => {
  function fixture() {
    const camera = { id: 'registry-a', tenantId: 'tenant-a', cameraId: 'cam-a', agentId: 'agent-a', siteId: 'site-a' };
    const projection = { tenantId: camera.tenantId, registryId: camera.id, cameraId: camera.cameraId,
      siteId: camera.siteId, calibrationVersion: 4, projectionSeq: 59 };
    const calibration = { ...projection, id: 'calibration-a', agentId: camera.agentId, status: 'published',
      frame: { streamVariant: 'hd_ai' } };
    const issuedQuery = createSortedLeanQuery({ ...projection, projection });
    const publicationQuery = createSortedLeanQuery<{ seq: number } | null>({ seq: 42 });
    const findPublication = jest.fn().mockReturnValue(publicationQuery);
    const projectionModel = { findOne: jest.fn().mockReturnValue(issuedQuery) };
    const service = new TopologySyncService({} as never, {} as never, {} as never,
      { findOne: () => createSortedLeanQuery(calibration) } as never, {} as never,
      { db, findOne: findPublication } as never, {} as never, projectionModel as never);
    return { service, projection, calibration, camera, projectionModel, issuedQuery, publicationQuery, findPublication };
  }

  it('issues readiness metadata for the same scoped publication and durable projection', async () => {
    const h = fixture();
    await expect(h.service.getManagedProjection(h.projection.tenantId, h.camera as never)).resolves.toEqual({
      data: h.projection, readinessContext: { agentId: h.camera.agentId,
        streamVariant: h.calibration.frame.streamVariant, topologyCursor: '42' },
    });
    expect(h.projectionModel.findOne).toHaveBeenCalledWith({ tenantId: h.projection.tenantId,
      registryId: h.projection.registryId, calibrationVersion: h.projection.calibrationVersion });
    expect(h.issuedQuery.session).toHaveBeenCalledWith(session);
    expect(h.publicationQuery.session).toHaveBeenCalledWith(session);
    expect(h.findPublication).toHaveBeenCalledWith(expect.objectContaining({ tenantId: h.projection.tenantId,
      $or: expect.arrayContaining([expect.objectContaining({ entityId: h.calibration.id,
        entityVersion: h.projection.calibrationVersion })]) }));
  });

  it('withholds managed context when there is no matching publication event', async () => {
    const h = fixture();
    h.publicationQuery.exec.mockResolvedValueOnce(null);
    await expect(h.service.getManagedProjection(h.projection.tenantId, h.camera as never))
      .rejects.toThrow('Managed readiness publication is unavailable');
  });
});

describe('issued measurement snapshot', () => {
  it('joins the latest durable projection in the snapshot session, preserving its issued identity on reread', async () => {
    const h = issuedSnapshotFixture();
    const first = await h.service.getSnapshot(h.projection.tenantId, true);
    const second = await h.service.getSnapshot(h.projection.tenantId, true);
    expect(snapshotProjection(first)).toEqual(h.projection);
    expect(second.data.cameraCalibrations[0]).toEqual(first.data.cameraCalibrations[0]);
    expect(first.data.nextCursor).toBe('42');
    expect(h.projectionModel.aggregate).toHaveBeenCalledWith([
      { $match: { tenantId: h.projection.tenantId, $or: [{ registryId: h.projection.registryId,
        calibrationVersion: h.projection.calibrationVersion }] } },
      { $sort: { registryId: 1, calibrationVersion: 1, projectionSeq: -1 } },
      { $group: { _id: { registryId: '$registryId', calibrationVersion: '$calibrationVersion' }, row: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$row' } },
    ]);
    expect(h.aggregateQuery.session).toHaveBeenCalledWith(session);
    expect(h.calibration.measurementConfigProjection).toEqual(h.fixture.projection);
  });

  it('keeps legacy snapshots unchanged without reading measurement history', async () => {
    const h = issuedSnapshotFixture();
    const snapshot = await h.service.getSnapshot(h.projection.tenantId);
    expect(snapshot.data.cameraCalibrations[0]).not.toHaveProperty('measurementConfigProjection');
    expect(h.projectionModel.aggregate).not.toHaveBeenCalled();
  });

  it('does not resurrect embedded configuration when no durable issued projection exists', async () => {
    const h = issuedSnapshotFixture();
    h.rows.splice(0);
    const snapshot = await h.service.getSnapshot(h.projection.tenantId, true);
    expect(snapshot.data.cameraCalibrations[0]).not.toHaveProperty('measurementConfigProjection');
  });

  it('does not expose a disabled calibration or its former issued configuration', async () => {
    const h = issuedSnapshotFixture();
    h.calibration.status = 'disabled';
    const snapshot = await h.service.getSnapshot(h.projection.tenantId, true);
    expect(snapshot.data.cameraCalibrations).toEqual([]);
    expect(h.projectionModel.aggregate).not.toHaveBeenCalled();
  });

  it('returns a durable withdrawal instead of the previous active binding set', async () => {
    const h = issuedSnapshotFixture();
    Object.assign(h.projection, { geometries: [], bindings: [], rules: [],
      geometryRevisionIdByMeasurementBindingId: {}, geometryRevisionIdByRuleId: {} });
    const snapshot = await h.service.getSnapshot(h.projection.tenantId, true);
    expect(snapshotProjection(snapshot)).toEqual(h.projection);
    expect(snapshotProjection(snapshot)?.bindings).toEqual([]);
  });

  it.each(['camera', 'site'])('withholds configuration if the current %s identity no longer matches the published calibration', async field => {
    const h = issuedSnapshotFixture();
    if (field === 'camera') h.camera.cameraId = 'replacement-camera';
    else h.camera.siteId = 'replacement-site';
    const snapshot = await h.service.getSnapshot(h.projection.tenantId, true);
    expect(snapshotProjection(snapshot)).toBeUndefined();
    expect(h.projectionModel.aggregate).not.toHaveBeenCalled();
  });

  it.each(['tenant', 'sequence', 'camera', 'site', 'calibration'])(
    'fails closed for inconsistent %s provenance and releases the snapshot session', async (field) => {
      const h = issuedSnapshotFixture();
      if (field === 'tenant') h.rows[0].tenantId = 'another-tenant';
      if (field === 'sequence') h.rows[0].projectionSeq += 1;
      if (field === 'camera') h.projection.cameraId = 'another-camera';
      if (field === 'site') h.projection.siteId = 'another-site';
      if (field === 'calibration') h.projection.calibrationVersion += 1;
      const closedBefore = session.endSession.mock.calls.length;
      await expect(h.service.getSnapshot(h.fixture.projection.tenantId, true)).rejects.toThrow();
      expect(session.endSession.mock.calls.length).toBe(closedBefore + 1);
    },
  );
});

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

    const criteria = {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      registryId: 'tenant-a-agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 2,
      geometryId: 'queue-zone',
      ruleId: 'queue-rule',
      criteriaRevisionId: 'queue-r2',
      criteriaHash: 'sha256:' + 'a'.repeat(64),
      intent: 'queue_zone',
      active: true,
      enabled: true,
      alertTypeKey: 'queue-full',
      severity: 'medium',
      schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      queueDepthThreshold: 4,
    };
    const criteriaQuery = createSortedLeanQuery([
      { ...criteria, criteria },
      { ...criteria, calibrationVersion: 1, criteria: { ...criteria, calibrationVersion: 1 } },
    ]);
    const service = new TopologySyncService(
      { find: jest.fn().mockReturnValue(sites) } as never,
      { find: jest.fn().mockReturnValue(zones) } as never,
      { find: jest.fn().mockReturnValue(cameras) } as never,
      { find: jest.fn().mockReturnValue(cameraCalibrations) } as never,
      { find: jest.fn().mockReturnValue(agents) } as never,
      { db, findOne: jest.fn().mockReturnValue(latestEvent) } as never,
      { find: () => criteriaQuery } as never,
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
        aiRuleCriteria: [
          expect.objectContaining({
            criteriaRevisionId: 'queue-r2',
            alertTypeKey: 'queue-full',
            calibrationVersion: 2,
          }),
        ],
        nextCursor: '1842',
      },
    });
    expect(criteriaQuery.session).toHaveBeenCalledWith(session);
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
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findOne: jest
          .fn()
          .mockReturnValueOnce(createSortedLeanQuery({ seq: 1 }))
          .mockReturnValue(createSortedLeanQuery({ seq: 1843 })),
        find: jest.fn().mockReturnValue({
          sort: eventQuery.sort,
          limit: eventQuery.limit,
          lean: eventQuery.lean,
          exec: eventQuery.exec,
        }),
      } as never,
      { find: () => createSortedLeanQuery([]) } as never,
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
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findOne: jest
          .fn()
          .mockReturnValueOnce(createSortedLeanQuery({ seq: 1 }))
          .mockReturnValue(createSortedLeanQuery({ seq: 1843 })),
        find: jest.fn().mockReturnValue({
          sort: eventQuery.sort,
          limit: eventQuery.limit,
          lean: eventQuery.lean,
          exec: eventQuery.exec,
        }),
      } as never,
      { find: () => createSortedLeanQuery([]) } as never,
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
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findOne: jest
          .fn()
          .mockReturnValueOnce(createSortedLeanQuery({ seq: 1 }))
          .mockReturnValue(createSortedLeanQuery({ seq: 1843 })),
        find: jest.fn().mockReturnValue({
          sort: eventQuery.sort,
          limit: eventQuery.limit,
          lean: eventQuery.lean,
          exec: eventQuery.exec,
        }),
      } as never,
      { find: () => createSortedLeanQuery([]) } as never,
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
      { find: jest.fn().mockReturnValue(sites) } as never,
      { find: jest.fn().mockReturnValue(zones) } as never,
      { find: jest.fn().mockReturnValue(cameras) } as never,
      { find: jest.fn().mockReturnValue(cameraCalibrations) } as never,
      { find: jest.fn().mockReturnValue(agents) } as never,
      { db, findOne: jest.fn().mockReturnValue(latestEvent) } as never,
      { find: () => createSortedLeanQuery([]) } as never,
    );

    await expect(service.getSnapshot('tenant-a')).resolves.toEqual({
      data: {
        sites: [],
        zones: [],
        cameras: [],
        cameraCalibrations: [],
        aiRuleCriteria: [],
        nextCursor: '0',
      },
    });
  });
});

describe('topology cursor recovery', () => {
  function serviceFor(first: number | null, last: number | null) {
    const model = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(createSortedLeanQuery(first === null ? null : { seq: first }))
        .mockReturnValueOnce(createSortedLeanQuery(last === null ? null : { seq: last })),
      find: jest.fn().mockReturnValue(createSortedLeanQuery([])),
    };
    return {
      model,
      service: new TopologySyncService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        model as never,
        {} as never,
      ),
    };
  }
  it.each(['0', '98', '102'])(
    'requires snapshot recovery for expired or future cursor %s',
    async (cursor) => {
      const { service, model } = serviceFor(100, 101);
      await expect(service.listChanges('tenant-a', cursor)).rejects.toMatchObject({
        status: 410,
        response: expect.objectContaining({
          code: 'topology_cursor_expired',
          snapshotPath: '/api/topology/snapshot',
        }),
      });
      expect(model.find).not.toHaveBeenCalled();
    },
  );
  it('advances an empty filtered feed to the tenant watermark', async () => {
    const { service, model } = serviceFor(1, 100);
    await expect(service.listChanges('tenant-a', '99', 10, ['camera'])).resolves.toEqual({
      data: { changes: [], nextCursor: '100' },
    });
    expect(model.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      seq: { $gt: 99 },
      entityType: { $in: ['camera'] },
    });
  });
  it('ends the snapshot session when a read fails', async () => {
    const failure = new Error('read failed');
    const query = createSortedLeanQuery([]);
    query.exec.mockRejectedValueOnce(failure);
    const service = new TopologySyncService(
      { find: () => query } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { db } as never,
      { find: () => createSortedLeanQuery([]) } as never,
    );
    await expect(service.getSnapshot('tenant-a')).rejects.toBe(failure);
    expect(session.endSession).toHaveBeenCalled();
    expect(session.withTransaction).toHaveBeenCalledWith(expect.any(Function), {
      readConcern: { level: 'snapshot' },
    });
    expect(query.session).toHaveBeenCalledWith(session);
  });
});

it('streams criteria revisions and deletion tombstones without losing optional Alert Type', async () => {
  const rows = [
    {
      seq: 1,
      eventId: 'criteria-upsert',
      type: 'topology.aiRuleCriteria.upsert',
      entityType: 'aiRuleCriteria',
      entityId: 'r1',
      occurredAt: new Date(),
      payload: { criteriaRevisionId: 'r1', alertTypeKey: 'queue-full' },
    },
    {
      seq: 2,
      eventId: 'criteria-delete',
      type: 'topology.aiRuleCriteria.delete',
      entityType: 'aiRuleCriteria',
      entityId: 'r1',
      occurredAt: new Date(),
      tombstone: { id: 'r1', registryId: 'camera-1', calibrationVersion: 2 },
    },
  ];
  const service = new TopologySyncService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {
      findOne: jest
        .fn()
        .mockReturnValueOnce(createSortedLeanQuery({ seq: 1 }))
        .mockReturnValueOnce(createSortedLeanQuery({ seq: 2 })),
      find: () => createSortedLeanQuery(rows),
    } as never,
    {} as never,
  );
  const result = await service.listChanges('tenant-a', '0', 100, ['aiRuleCriteria']);
  expect(result.data.changes[0].payload).toMatchObject({ alertTypeKey: 'queue-full' });
  expect(result.data.changes[1].tombstone).toMatchObject({ id: 'r1', calibrationVersion: 2 });
  expect(result.data.nextCursor).toBe('2');
});

it('completes a publication before advancing a limited changes page', async () => {
  const row = {
    seq: 1,
    correlationId: 'publication-1',
    eventId: 'e1',
    type: 'topology.aiRuleCriteria.upsert',
    entityType: 'aiRuleCriteria',
    entityId: 'rule1',
    occurredAt: new Date(),
  };
  const find = jest
    .fn()
    .mockReturnValueOnce(createSortedLeanQuery([row]))
    .mockReturnValueOnce(createSortedLeanQuery([{ ...row, seq: 2, eventId: 'e2' }]));
  const service = new TopologySyncService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {
      findOne: jest
        .fn()
        .mockReturnValueOnce(createSortedLeanQuery({ seq: 1 }))
        .mockReturnValueOnce(createSortedLeanQuery({ seq: 2 })),
      find,
    } as never,
    {} as never,
  );
  const result = await service.listChanges('tenant-a', '0', 1);
  expect(result.data.changes.map((row) => row.publicationId)).toEqual([
    'publication-1',
    'publication-1',
  ]);
  expect(result.data.nextCursor).toBe('2');
  expect(find).toHaveBeenLastCalledWith({
    tenantId: 'tenant-a',
    seq: { $gt: 1 },
    correlationId: 'publication-1',
  });
});


it('machine opt-in preserves the publication cursor and immutable compiled payload while legacy changes strip only the opt-in field', async () => {
  const fixture=require('../../../../artifacts/workflow-recovery-20261001/execution/drawing/D07-retained-compiled-fixture.json');
  const payload={...fixture.calibration,measurementConfigProjection:fixture.projection};
  const rows=[{seq:1,eventId:'compiled-1',correlationId:'publication-compiled',type:'topology.camera.upsert',entityType:'camera',entityId:'camera-1',occurredAt:new Date(),schemaVersion:1,payload:{id:'camera-1'}},
    {seq:2,eventId:'compiled-2',correlationId:'publication-compiled',type:'topology.cameraCalibration.upsert',entityType:'cameraCalibration',entityId:fixture.calibration.id,occurredAt:new Date(),schemaVersion:1,payload}];
  const model={findOne:jest.fn().mockReturnValueOnce(createSortedLeanQuery({seq:1})).mockReturnValueOnce(createSortedLeanQuery({seq:2})).mockReturnValueOnce(createSortedLeanQuery({seq:1})).mockReturnValueOnce(createSortedLeanQuery({seq:2})),find:jest.fn()
    .mockReturnValueOnce(createSortedLeanQuery([rows[0]])).mockReturnValueOnce(createSortedLeanQuery([rows[1]]))
    .mockReturnValueOnce(createSortedLeanQuery([rows[0]])).mockReturnValueOnce(createSortedLeanQuery([rows[1]]))};
  const service=new TopologySyncService({} as never,{} as never,{} as never,{} as never,{} as never,model as never,{} as never);
  const legacy=await service.listChanges(fixture.calibration.tenantId,'0',1,undefined);
  const opted=await service.listChanges(fixture.calibration.tenantId,'0',1,undefined,true);
  expect(legacy.data.nextCursor).toBe('2');expect(opted.data.nextCursor).toBe('2');
  expect(legacy.data.changes.map(x=>x.publicationId)).toEqual(opted.data.changes.map(x=>x.publicationId));
  expect(legacy.data.changes[1].payload).toEqual(fixture.calibration);
  expect(opted.data.changes[1].payload).toEqual(payload);expect(rows[1].payload).toEqual(payload);
  expect(model.find).toHaveBeenCalledWith(expect.objectContaining({tenantId:fixture.calibration.tenantId}));
});
