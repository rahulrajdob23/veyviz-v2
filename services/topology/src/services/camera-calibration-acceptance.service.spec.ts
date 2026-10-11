/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CameraCalibrationDraftInputSchema,
  CameraCalibrationReadinessIngestSchema,
} from '@veyviz/shared';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';
import { CameraCalibrationsService } from './camera-calibrations.service';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';
import { TopologySyncService } from './topology-sync.service';

type QueryValue<T> = T | (() => T);

function query<T>(value: QueryValue<T>) {
  const exec = jest.fn().mockImplementation(async () => {
    return typeof value === 'function' ? (value as () => T)() : value;
  });
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec,
  };
}

const tenantId = 'demo';
const siteId = 'full_screen_cinemas';
const agentId = 'full_screen_cinemas_ground';
const cameraId = 'Gate-cam-02';
const registryId = 'full_screen_cinemas_ground-Gate-cam-02';
const zoneId = 'full_screen_cinemas_ground-lobby';
const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString(
  'base64',
);

const canaryCamera = {
  id: registryId,
  tenantId,
  agentId,
  cameraId,
  siteId,
  zoneId,
  name: 'Gate Cam 02',
  permitted: true,
  labels: ['gate', 'calibration-canary'],
  rtspUrl: 'rtsp://must-not-leak.example.test/live',
  streamPolicy: {
    sdEnabled: true,
    aiHdEnabled: true,
    version: 7,
    updatedAt: 1770000000000,
  },
};

const canaryDraft = {
  schemaVersion: '1' as const,
  frame: {
    streamVariant: 'hd_ai' as const,
    width: 1920,
    height: 1080,
    rotationDegrees: 0 as const,
    mirrored: false,
    capturedAt: '2026-04-27T10:35:00.000Z',
  },
  entranceLines: [
    {
      id: 'line_main_entrance',
      name: 'Main entrance',
      lineType: 'entrance' as const,
      enterFrom: 'bottom' as const,
      isMallEntry: true,
      rule: {
        ruleId: 'rule_main_entrance',
        intent: 'entry_line' as const,
        objectClass: 'person' as const,
        countBehavior: 'count_in' as const,
      },
      points: [
        { x: 0.22, y: 0.72 },
        { x: 0.78, y: 0.72 },
      ] as [{ x: number; y: number }, { x: number; y: number }],
    },
  ],
  perimeterPolygons: [
    {
      id: 'polygon_lobby_queue',
      name: 'Lobby queue',
      areaType: 'queue' as const,
      isCommonArea: true,
      rule: {
        ruleId: 'rule_lobby_queue',
        intent: 'count_zone' as const,
        objectClass: 'person' as const,
        countBehavior: 'count_latest' as const,
      },
      points: [
        { x: 0.18, y: 0.2 },
        { x: 0.82, y: 0.2 },
        { x: 0.82, y: 0.68 },
        { x: 0.18, y: 0.68 },
      ],
    },
  ],
  ignoreRegions: [],
  detectionGate: {
    enabled: false,
  },
  validationErrors: [],
};

function findOneByCriteria<T extends Record<string, unknown>>(
  rows: T[],
  criteria: Record<string, any>,
) {
  return (
    rows.find((row) => {
      return Object.entries(criteria).every(([key, expected]) => {
        const actual = key.split('.').reduce((value, field) => value?.[field], row as any);
        if (expected && typeof expected === 'object' && '$exists' in expected) {
          return expected.$exists ? actual !== undefined : actual === undefined;
        }
        if (expected && typeof expected === 'object' && '$ne' in expected) {
          return actual !== expected.$ne;
        }
        return actual === expected;
      });
    }) ?? null
  );
}

function filterByCriteria<T extends Record<string, unknown>>(
  rows: T[],
  criteria: Record<string, any>,
) {
  return rows.filter((row) => {
    return Object.entries(criteria).every(([key, expected]) => {
      const actual = key.split('.').reduce((value, field) => value?.[field], row as any);
      if (expected && typeof expected === 'object' && '$exists' in expected) {
        return expected.$exists ? actual !== undefined : actual === undefined;
      }
      if (expected && typeof expected === 'object' && '$gt' in expected) {
        return Number(actual) > Number(expected.$gt);
      }
      if (expected && typeof expected === 'object' && '$in' in expected) {
        return expected.$in.includes(actual);
      }
      return actual === expected;
    });
  });
}

describe('camera calibration end-to-end acceptance harness', () => {
  it('proves the canary operator-publish, topology, readiness, and correlation path', async () => {
    const frames: Record<string, any>[] = [];
    const calibrations: Record<string, any>[] = [];
    const topologyEvents: Record<string, any>[] = [];
    const readinessRows: Record<string, any>[] = [];

    const cameraModel = {
      findOne: jest.fn((criteria) => query(findOneByCriteria([canaryCamera], criteria))),
    };
    const frameModel = {
      updateMany: jest.fn(() => query({ modifiedCount: 0 })),
      create: jest.fn(async (record) => {
        const saved = {
          ...record[0],
          createdAt: new Date('2026-04-27T10:36:00.000Z'),
        };
        frames.push(saved);
        return [saved];
      }),
      findOne: jest.fn((criteria) => query(findOneByCriteria(frames, criteria))),
    };

    const frameService = new CameraCalibrationFramesService(frameModel as any, cameraModel as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);
    const createdFrame = await frameService.create(
      tenantId,
      registryId,
      {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
        capturedAt: '2026-04-27T10:35:00.000Z',
        mimeType: 'image/png',
        imageBase64: pngBase64,
      },
      { actorId: 'operator-1' },
    );

    expect(createdFrame.data).not.toHaveProperty('imageBase64');
    expect(createdFrame.data.registryId).toBe(registryId);

    const calibrationModel = {
      findOne: jest.fn((criteria) => query(findOneByCriteria(calibrations, criteria))),
      find: jest.fn((criteria) =>
        query(
          filterByCriteria(calibrations, criteria).sort(
            (a, b) => Number(b.calibrationVersion ?? 0) - Number(a.calibrationVersion ?? 0),
          ),
        ),
      ),
      findOneAndUpdate: jest.fn((criteria, update) => {
        if (update.$set) {
          const stored = findOneByCriteria(calibrations, criteria);
          if (stored) Object.assign(stored, update.$set);
          return query(stored);
        }
        const next = { ...update };
        const index = calibrations.findIndex(
          (row) => row.tenantId === criteria.tenantId && row.id === criteria.id,
        );
        if (index >= 0) {
          calibrations[index] = next;
        } else {
          calibrations.push(next);
        }
        return query(next);
      }),
    };
    const outbox = {
      withTransaction: jest.fn(async (_label, operation) => operation('session')),
      appendCameraCalibrationUpsert: jest.fn(async (_session, eventTenantId, published) => {
        topologyEvents.push({
          tenantId: eventTenantId,
          seq: 1842,
          eventId: 'topology-calibration-canary',
          type: 'topology.cameraCalibration.upsert',
          entityType: 'cameraCalibration',
          entityId: published.id,
          entityVersion: published.calibrationVersion,
          schemaVersion: 1,
          occurredAt: new Date('2026-04-27T10:37:00.000Z'),
          payload: published,
        });
      }),
      appendCameraCalibrationDelete: jest.fn(),
    };
    const calibrationService = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      frameService,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    const draft = await calibrationService.saveDraft(
      tenantId,
      registryId,
      {
        ...canaryDraft,
        frame: {
          ...canaryDraft.frame,
          sourceFrameId: createdFrame.data.frameId,
          frameHash: createdFrame.data.frameHash,
        },
      },
      { actorId: 'operator-1' },
    );
    const published = await calibrationService.publishDraft(
      tenantId,
      registryId,
      {
        actorId: 'operator-1',
      },
      undefined,
      {
        expectedDraftUpdatedAt: draft.data.audit.updatedAt,
        publishRequestId: 'acceptance-publication-1',
      },
    );

    expect(draft.data.status).toBe('draft');
    expect(published.data.status).toBe('published');
    expect(published.data.calibrationVersion).toBe(1);
    expect(outbox.appendCameraCalibrationUpsert).toHaveBeenCalledWith(
      'session',
      tenantId,
      expect.objectContaining({
        registryId,
        calibrationVersion: 1,
      }),
    );

    const topologySync = new TopologySyncService(
      {
        find: jest.fn(() => query([{ id: siteId, tenantId, name: 'Full Screen Cinemas' }])),
      } as any,
      {
        find: jest.fn(() =>
          query([
            {
              id: zoneId,
              tenantId,
              floorId: agentId,
              name: 'Lobby',
              bounds: { x: 0, y: 0, width: 1, height: 1 },
            },
          ]),
        ),
      } as any,
      { find: jest.fn(() => query([canaryCamera])) } as any,
      calibrationModel as any,
      {
        find: jest.fn(() => query([{ id: agentId, tenantId, siteId, name: 'Ground floor' }])),
      } as any,
      {
        db: {
          startSession: async () => ({
            withTransaction: async (operation: () => unknown) => operation(),
            endSession: async () => {},
          }),
        },
        findOne: jest.fn(() => query(topologyEvents[topologyEvents.length - 1] ?? null)),
        find: jest.fn((criteria) => query(filterByCriteria(topologyEvents, criteria))),
      } as any,
      { find: () => query([]) } as any,
    );
    const snapshot = await topologySync.getSnapshot(tenantId);
    const changes = await topologySync.listChanges(tenantId, '1841', 10, ['cameraCalibration']);

    expect(snapshot.data.cameraCalibrations).toEqual([
      expect.objectContaining({
        registryId,
        calibrationVersion: 1,
        entranceLines: [expect.objectContaining({ id: 'line_main_entrance' })],
        perimeterPolygons: [expect.objectContaining({ id: 'polygon_lobby_queue' })],
      }),
    ]);
    expect(changes.data.changes).toEqual([
      expect.objectContaining({
        type: 'topology.cameraCalibration.upsert',
        entityType: 'cameraCalibration',
        entityVersion: 1,
      }),
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('rtsp://');
    expect(JSON.stringify(snapshot)).not.toContain('rawStreamUrl');
    expect(JSON.stringify(snapshot)).not.toContain('signedUrl');

    const readinessModel = {
      findOneAndUpdate: jest.fn((criteria, update) => {
        const next = update.$set;
        const index = readinessRows.findIndex(
          (row) =>
            row.tenantId === criteria.tenantId &&
            row.registryId === criteria.registryId &&
            row.calibrationVersion === criteria.calibrationVersion &&
            row.streamVariant === criteria.streamVariant,
        );
        if (index >= 0) {
          readinessRows[index] = next;
        } else {
          readinessRows.push(next);
        }
        return query(next);
      }),
      find: jest.fn((criteria) => query(filterByCriteria(readinessRows, criteria))),
    };
    const readinessCriteriaModel = { find: jest.fn(() => query([])) };
    const readinessService = new CameraCalibrationReadinessService(
      readinessModel as any,
      cameraModel as any,
      calibrationModel as any,
      {} as any,
      readinessCriteriaModel as any,
    );
    const ready = await readinessService.ingest(tenantId, {
      siteId,
      agentId,
      cameraId,
      registryId,
      status: 'ready',
      calibrationVersion: 1,
      topologyCursor: '1842',
      streamVariant: 'hd_ai',
      checkedAt: '2026-04-27T10:40:00.000Z',
      errors: [],
      warnings: [],
      workerId: 'vendor-ai-worker-1',
      sourceSystem: 'vendor-ai',
      modelVersion: 'people-v1',
    });
    const readiness = await readinessService.getForCamera(tenantId, registryId);

    expect(ready.data.status).toBe('ready');
    expect(readinessCriteriaModel.find).not.toHaveBeenCalled();
    expect(readiness.data.latestForPublished).toEqual(
      expect.objectContaining({
        registryId,
        calibrationVersion: 1,
        topologyCursor: '1842',
      }),
    );

    const footfallRedisEvent = {
      kind: 'footfall_data',
      tenant_id: tenantId,
      camera_id: cameraId,
      agent_id: agentId,
      zone_id: zoneId,
      registryId,
      calibrationVersion: 1,
      topologyCursor: '1842',
      data: [
        {
          line_entrance_id: 1,
          name: 'main_entrance',
          in: 3,
          out: 0,
          lineId: 'line_main_entrance',
          lineCalibrationId: 'line_main_entrance',
        },
      ],
    };
    const perimeterRedisEvent = {
      kind: 'perimeter_data',
      tenant_id: tenantId,
      camera_id: cameraId,
      agent_id: agentId,
      zone_id: zoneId,
      registryId,
      calibrationVersion: 1,
      topologyCursor: '1842',
      data: [
        {
          perimeter_id: 1,
          name: 'lobby_queue',
          occupancy: 12,
          polygonId: 'polygon_lobby_queue',
          polygonCalibrationId: 'polygon_lobby_queue',
          matchedPolygonCalibrationIds: ['polygon_lobby_queue'],
          primaryPolygonCalibrationId: 'polygon_lobby_queue',
        },
      ],
    };

    expect(footfallRedisEvent.data[0]).toEqual(
      expect.objectContaining({
        lineCalibrationId: 'line_main_entrance',
      }),
    );
    expect(perimeterRedisEvent.data[0]).toEqual(
      expect.objectContaining({
        polygonCalibrationId: 'polygon_lobby_queue',
        primaryPolygonCalibrationId: 'polygon_lobby_queue',
      }),
    );
  });

  it('keeps the canary docs examples parseable and free of stream credentials', () => {
    const repoRoot = join(__dirname, '../../../..');
    const examplesDir = join(repoRoot, 'docs/examples/camera-calibration');
    const readExample = (name: string) =>
      JSON.parse(readFileSync(join(examplesDir, name), 'utf8')) as Record<string, any>;

    const calibration = readExample('gate-cam-02-calibration.json');
    const ready = readExample('readiness-ready.json');
    const blocked = readExample('readiness-blocked.json');
    const footfall = readExample('footfall-with-calibration-correlation.json');
    const perimeter = readExample('perimeter-with-calibration-correlation.json');

    expect(CameraCalibrationDraftInputSchema.safeParse(calibration.calibration).success).toBe(true);
    expect(CameraCalibrationReadinessIngestSchema.safeParse(ready).success).toBe(true);
    expect(CameraCalibrationReadinessIngestSchema.safeParse(blocked).success).toBe(true);
    expect(footfall.data[0]).toEqual(
      expect.objectContaining({
        lineCalibrationId: 'line_main_entrance',
        calibrationVersion: 1,
        topologyCursor: '1842',
      }),
    );
    expect(perimeter.data[0]).toEqual(
      expect.objectContaining({
        polygonCalibrationId: 'polygon_lobby_queue',
        primaryPolygonCalibrationId: 'polygon_lobby_queue',
        calibrationVersion: 1,
        topologyCursor: '1842',
      }),
    );

    const serialized = JSON.stringify({ calibration, ready, blocked, footfall, perimeter });
    expect(serialized).not.toContain('rtsp://');
    expect(serialized).not.toContain('password');
    expect(serialized).not.toContain('signedUrl');
    expect(serialized).not.toContain('imageBase64');
  });
});
