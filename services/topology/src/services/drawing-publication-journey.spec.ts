import { AiRuleCriteriaService } from './ai-rule-criteria.service';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';
import { CameraCalibrationsService } from './camera-calibrations.service';
import {
  toTopologySyncAiRuleCriteria,
  toTopologySyncCameraCalibration,
} from './topology-sync.utils';

type CriteriaRow = Record<string, unknown> & {
  ruleId: string;
  geometryId: string;
  criteriaRevisionId: string;
  alertTypeKey: string;
  criteriaHash: string;
  intent: string;
  calibrationVersion: number;
};
type SyncEventRow = Record<string, unknown> & {
  tenantId: string;
  seq: number;
  type: string;
  entityType: string;
  entityId: string;
  entityVersion?: number;
  payload: Record<string, unknown>;
};

function query<T>(value: T | (() => T)) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest
      .fn()
      .mockImplementation(async () => (typeof value === 'function' ? (value as () => T)() : value)),
  };
}

describe('Drawing publication to AI applied-revision receipt', () => {
  it('requires acknowledgement of both separately typed rule revisions', async () => {
    const camera = {
      id: 'agent-1-cam-01',
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-01',
      siteId: 'site-1',
      name: 'Entrance Camera',
      enabledAiRuleIntents: ['queue_zone'],
    };
    const draft = {
      updatedAt: new Date('2026-04-15T10:00:00.000Z'),
      id: `${camera.id}:calibration:draft`,
      tenantId: camera.tenantId,
      registryId: camera.id,
      status: 'draft',
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [],
      perimeterPolygons: [
        {
          id: 'poly-queue',
          name: 'Queue zone',
          areaType: 'queue',
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
          ],
          rule: {
            ruleId: 'rule-queue',
            intent: 'queue_zone',
            alertTypeKey: 'lobby_queue',
          },
        },
        {
          id: 'poly-crowd',
          name: 'Crowd zone',
          areaType: 'crowd',
          points: [
            { x: 0.5, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.8, y: 0.4 },
          ],
          rule: {
            ruleId: 'rule-crowd',
            intent: 'queue_zone',
            alertTypeKey: 'crowd_alert',
          },
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
    };
    const criteriaRows: CriteriaRow[] = [];
    const events: SyncEventRow[] = [];
    const readinessRows: Record<string, unknown>[] = [];
    const fakeSession = {} as never;
    let published: Record<string, unknown> | null = null;
    const cameraModel = { findOne: jest.fn(() => query(camera)) };
    const calibrationModel = {
      findOne: jest.fn((filter: Record<string, unknown>) =>
        query(() =>
          filter['reviewedPublication.publishRequestId']
            ? (published?.reviewedPublication as { publishRequestId?: string } | undefined)
                ?.publishRequestId === filter['reviewedPublication.publishRequestId']
              ? published
              : null
            : filter.status === 'draft'
              ? draft
              : filter.calibrationVersion && typeof filter.calibrationVersion === 'object'
                ? published
                : published,
        ),
      ),
      findOneAndUpdate: jest.fn((_filter: unknown, update: Record<string, unknown>) =>
        query(() => (update.$set ? draft : (published = update))),
      ),
    };
    const criteriaModel = {
      find: jest.fn((filter: Record<string, unknown>) =>
        query(() =>
          criteriaRows.filter((row) =>
            Object.entries(filter).every(([key, value]) =>
              key === '$or'
                ? (value as Record<string, unknown>[]).some((branch) =>
                    Object.entries(branch).every(([field, expected]) => row[field] === expected),
                  )
                : row[key] === value,
            ),
          ),
        ),
      ),
      create: jest.fn(async (rows: CriteriaRow[]) => criteriaRows.push(...rows)),
      updateMany: jest.fn(),
    };
    const addEvent = (
      type: string,
      entityType: string,
      entityId: string,
      payload: Record<string, unknown>,
      entityVersion?: number,
    ) => {
      const event = {
        tenantId: camera.tenantId,
        seq: events.length + 1,
        type,
        entityType,
        entityId,
        entityVersion,
        payload,
      };
      events.push(event);
      return event.seq;
    };
    const outbox = {
      withTransaction: jest.fn((_label: string, operation: (session: never) => Promise<unknown>) =>
        operation(fakeSession),
      ),
      appendCameraCalibrationUpsert: jest.fn((_session, _tenantId, row) =>
        addEvent(
          'topology.cameraCalibration.upsert',
          'cameraCalibration',
          row.id,
          toTopologySyncCameraCalibration(row),
          row.calibrationVersion,
        ),
      ),
      appendAiRuleCriteriaUpsert: jest.fn((_session, _tenantId, row) =>
        addEvent(
          'topology.aiRuleCriteria.upsert',
          'aiRuleCriteria',
          row.criteriaRevisionId,
          toTopologySyncAiRuleCriteria(row),
        ),
      ),
      appendAiRuleCriteriaDelete: jest.fn(),
    };
    const readinessModel = {
      findOneAndUpdate: jest.fn((_filter, update) =>
        query(() => {
          readinessRows.push(update.$set);
          return update.$set;
        }),
      ),
    };
    const syncEventModel = {
      findOne: jest.fn((filter: Record<string, unknown>) =>
        query(() => {
          const matching = events.filter(
            (event) =>
              event.tenantId === filter.tenantId &&
              (!filter.$or ||
                (event.entityType === 'cameraCalibration' && event.entityVersion === 1) ||
                (event.entityType === 'aiRuleCriteria' &&
                  event.payload.registryId === camera.id &&
                  event.payload.calibrationVersion === 1)),
          );
          return matching.sort((left, right) => right.seq - left.seq)[0] ?? null;
        }),
      ),
    };

    const resolvedAlertTypes = {
      lobby_queue: {
        key: 'lobby_queue',
        enabled: true,
        scope: { siteIds: [camera.siteId] },
      },
      crowd_alert: {
        key: 'crowd_alert',
        enabled: true,
        scope: { siteIds: [camera.siteId] },
      },
    };
    // Controlled taxonomy-fence leaf, matching the focused service fixtures; this is not a fence-race proof.
    const taxonomy = { resolve: jest.fn(async () => resolvedAlertTypes) };
    const criteriaService = new AiRuleCriteriaService(
      criteriaModel as never,
      cameraModel as never,
      calibrationModel as never,
      outbox as never,
      taxonomy as never,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    const calibrationService = new CameraCalibrationsService(
      calibrationModel as never,
      cameraModel as never,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as never,
      outbox as never,
      criteriaService,
      undefined,
      undefined,
      undefined,
      taxonomy as never,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    const readinessService = new CameraCalibrationReadinessService(
      readinessModel as never,
      cameraModel as never,
      calibrationModel as never,
      syncEventModel as never,
      criteriaModel as never,
    );

    const publication = await calibrationService.publishDraft(
      camera.tenantId,
      camera.id,
      {},
      resolvedAlertTypes,
      {
        expectedDraftUpdatedAt: draft.updatedAt.toISOString(),
        publishRequestId: 'drawing-journey-publication-1',
      },
    );
    expect(publication.data).toMatchObject({ status: 'published', calibrationVersion: 1 });
    expect(taxonomy.resolve).toHaveBeenCalledWith(fakeSession, camera.tenantId, [
      'lobby_queue',
      'crowd_alert',
    ]);

    const rules = [
      {
        ruleId: 'rule-queue',
        geometryId: 'poly-queue',
        criteriaRevisionId: 'criteria-queue-v1',
        alertTypeKey: 'lobby_queue',
        ruleName: 'Lobby queue',
        queueDepthThreshold: 8,
      },
      {
        ruleId: 'rule-crowd',
        geometryId: 'poly-crowd',
        criteriaRevisionId: 'criteria-crowd-v1',
        alertTypeKey: 'crowd_alert',
        ruleName: 'Lobby crowd',
        crowdThreshold: 24,
      },
    ];
    for (const rule of rules) {
      await criteriaService.activateRevision(
        camera.tenantId,
        camera.id,
        {
          ...rule,
          criteriaHash: `sha256:${'a'.repeat(64)}`,
          calibrationVersion: 1,
          intent: 'queue_zone',
          severity: 'high',
          schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
        },
        {},
        { key: rule.alertTypeKey, enabled: true, scope: { siteIds: [camera.siteId] } },
      );
    }
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3]);
    for (const rule of rules) {
      expect(taxonomy.resolve).toHaveBeenCalledWith(fakeSession, camera.tenantId, [
        rule.alertTypeKey,
      ]);
    }
    expect(events.slice(1).map((event) => event.payload.alertTypeKey)).toEqual([
      'lobby_queue',
      'crowd_alert',
    ]);

    const checkedAt = new Date(Date.now() - 60_000).toISOString();
    const receipt = {
      siteId: camera.siteId,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      registryId: camera.id,
      status: 'ready',
      calibrationVersion: 1,
      topologyCursor: '3',
      streamVariant: 'hd_ai',
      checkedAt,
      appliedAt: new Date(Date.now() - 120_000).toISOString(),
      processorGeneration: 'processor-generation-1',
      ruleReadiness: criteriaRows.map((row) => ({
        ruleId: row.ruleId,
        geometryId: row.geometryId,
        intent: row.intent,
        status: 'ready',
        criteriaRevisionId: row.criteriaRevisionId,
        criteriaHash: row.criteriaHash,
        aiGeometryHash: `sha256:${'b'.repeat(64)}`,
        supportedMetricKinds: ['queue_depth'],
        checkedAt,
        errors: [],
        warnings: [],
      })),
    };

    const accepted = await readinessService.ingest(camera.tenantId, receipt);
    expect(accepted.data).toMatchObject({
      status: 'ready',
      topologyCursor: '3',
      processorGeneration: 'processor-generation-1',
      ruleReadiness: criteriaRows.map((row) =>
        expect.objectContaining({
          ruleId: row.ruleId,
          criteriaRevisionId: row.criteriaRevisionId,
          criteriaHash: row.criteriaHash,
        }),
      ),
    });
    expect(readinessRows).toHaveLength(1);

    await expect(
      readinessService.ingest(camera.tenantId, { ...receipt, topologyCursor: '2' }),
    ).rejects.toThrow('published calibration cursor');
    await expect(
      readinessService.ingest(camera.tenantId, { ...receipt, topologyCursor: '4' }),
    ).rejects.toThrow('published calibration cursor');
    await expect(
      readinessService.ingest(camera.tenantId, { ...receipt, calibrationVersion: 2 }),
    ).rejects.toThrow('does not match published calibration');
    await expect(
      readinessService.ingest(camera.tenantId, { ...receipt, status: 'blocked' }),
    ).rejects.toThrow('published calibration cursor');
    expect(readinessRows).toHaveLength(1);
  });
});
