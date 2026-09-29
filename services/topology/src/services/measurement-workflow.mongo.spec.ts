import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import {
  CameraCalibrationEntity,
  CameraCalibrationSchema,
} from '../models/camera-calibration.model';
import {
  CameraCalibrationFrameEntity,
  CameraCalibrationFrameSchema,
} from '../models/camera-calibration-frame.model';
import {
  CameraCalibrationReadinessEntity,
  CameraCalibrationReadinessSchema,
} from '../models/camera-calibration-readiness.model';
import {
  TopologySyncEventEntity,
  TopologySyncEventSchema,
} from '../models/topology-sync-event.model';
import { SyncCounterEntity, SyncCounterSchema } from '../models/sync-counter.model';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';
import { AiRuleCriteriaService } from './ai-rule-criteria.service';
import { AiRuleCriteriaEntity, AiRuleCriteriaSchema } from '../models/ai-rule-criteria.model';
import { CameraCalibrationsService } from './camera-calibrations.service';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { DerivedMeasurementConfigurationService } from './derived-measurement-configuration.service';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('measurement workflow with real Mongo services', () => {
  it('connects frame, publication, controlled application receipts and derived scopes without manual counting configuration', async () => {
    const dbName = `measurement_workflow_${randomUUID().replaceAll('-', '')}`;
    const connection = await createConnection(uri!, { dbName }).asPromise();
    const priorFallback = process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'false';
    try {
      const cameras = connection.model(CameraEntity.name, CameraSchema);
      const agents = connection.model(AgentEntity.name, AgentSchema);
      const zones = connection.model(ZoneEntity.name, ZoneSchema);
      const calibrations = connection.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
      const frames = connection.model(
        CameraCalibrationFrameEntity.name,
        CameraCalibrationFrameSchema,
      );
      const receipts = connection.model(
        CameraCalibrationReadinessEntity.name,
        CameraCalibrationReadinessSchema,
      );
      const events = connection.model(TopologySyncEventEntity.name, TopologySyncEventSchema);
      const counters = connection.model(SyncCounterEntity.name, SyncCounterSchema);
      await Promise.all(
        [cameras, agents, zones, calibrations, frames, receipts, events, counters].map((model) =>
          model.init(),
        ),
      );
      const tenantId = 'tenant-a',
        siteId = 'site-a',
        agentId = 'floor-a',
        zoneId = 'store-a',
        registryId = 'camera-registry-a',
        cameraId = 'camera-a';
      await agents.create({ id: agentId, tenantId, siteId, name: 'Floor A', lastSeen: Date.now() });
      await agents.create({
        id: 'foreign-floor',
        tenantId: 'tenant-b',
        siteId,
        name: 'Foreign floor',
        lastSeen: Date.now(),
      });
      await zones.create({
        id: zoneId,
        tenantId,
        floorId: agentId,
        name: 'Store A',
        bounds: { x: 0, y: 0, width: 1, height: 1 },
      });
      await cameras.create({
        id: registryId,
        tenantId,
        siteId,
        agentId,
        cameraId,
        zoneId,
        name: 'Camera A',
        permitted: true,
        rtspUrl: 'rtsp://example.invalid/test',
      });
      const frameService = new CameraCalibrationFramesService(frames, cameras);
      const outbox = new TopologySyncOutboxService(events, counters, agents);
      const calibrationService = new CameraCalibrationsService(
        calibrations,
        cameras,
        frameService,
        outbox,
        new AiRuleCriteriaService(
          connection.model(AiRuleCriteriaEntity.name, AiRuleCriteriaSchema),
          cameras,
          calibrations,
          outbox,
        ),
        agents,
        zones,
      );
      const readinessService = new CameraCalibrationReadinessService(
        receipts,
        cameras,
        calibrations,
        events,
      );
      const derived = new DerivedMeasurementConfigurationService(
        cameras,
        calibrations,
        receipts,
        agents,
        zones,
      );
      const created = await frameService.create(
        tenantId,
        registryId,
        {
          streamVariant: 'hd_ai',
          width: 640,
          height: 360,
          rotationDegrees: 0,
          mirrored: false,
          capturedAt: new Date(Date.now() - 60_000).toISOString(),
          mimeType: 'image/png',
          imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString(
            'base64',
          ),
        },
        { actorId: 'operator-a' },
      );
      const frame = {
        sourceFrameId: created.data.frameId,
        frameHash: created.data.frameHash,
        streamVariant: created.data.streamVariant,
        width: 640,
        height: 360,
        rotationDegrees: 0,
        mirrored: false,
        capturedAt: created.data.capturedAt,
      };
      const points = [
        { x: 0.1, y: 0.2 },
        { x: 0.8, y: 0.2 },
      ];
      const lines = Array.from({ length: 4 }, (_, index) => ({
        id: `Door.Exact:${index}`,
        name: `Door ${index}`,
        enabled: index !== 3,
        lineType: 'entrance',
        enterFrom: 'left',
        isMallEntry: false,
        isFloorEntry: true,
        isStallEntry: true,
        measurementTarget: { floorId: agentId, zoneId },
        points,
        rule: {
          ruleId: `Rule.Exact:${index}`,
          intent: 'entry_line',
          objectClass: 'person',
          countBehavior: 'count_net',
        },
      }));
      const polygon = {
        id: 'Area.Exact',
        name: 'Direct area',
        enabled: true,
        areaType: 'generic_zone',
        measurementTarget: { floorId: agentId, zoneId },
        points: [...points, { x: 0.8, y: 0.8 }],
        rule: {
          ruleId: 'Rule.Area',
          intent: 'count_zone',
          objectClass: 'person',
          countBehavior: 'count_latest',
        },
      };
      const draft = {
        schemaVersion: '1',
        frame,
        entranceLines: lines,
        perimeterPolygons: [polygon],
        ignoreRegions: [],
        validationErrors: [],
      };
      await expect(
        calibrationService.saveDraft(tenantId, registryId, {
          ...draft,
          entranceLines: [{ ...lines[0], measurementTarget: { floorId: 'foreign-floor' } }],
        }),
      ).rejects.toThrow();
      await expect(calibrationService.saveDraft('tenant-b', registryId, draft)).rejects.toThrow();
      const savedDraft = await calibrationService.saveDraft(
        tenantId,
        registryId,
        { ...draft, expectedDraftUpdatedAt: null },
        { actorId: 'operator-a' },
      );
      const concurrent = await Promise.allSettled(
        [1, 2].map(() =>
          calibrationService.saveDraft(tenantId, registryId, {
            ...draft,
            expectedDraftUpdatedAt: savedDraft.data.audit.updatedAt,
          }),
        ),
      );
      expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(concurrent.filter((result) => result.status === 'rejected')).toHaveLength(1);
      expect(await derived.read(tenantId, siteId)).toEqual({ areas: [], boundarySets: [] });
      const published = await calibrationService.publishDraft(tenantId, registryId, {
        actorId: 'operator-a',
      });
      expect(published.data.calibrationVersion).toBe(1);
      expect(published.data.frame.sourceFrameId).toBe(created.data.frameId);
      expect(
        (await calibrationService.publishDraft(tenantId, registryId)).data.calibrationVersion,
      ).toBe(1);
      expect(
        await events.countDocuments({ tenantId, type: 'topology.cameraCalibration.upsert' }),
      ).toBe(1);
      expect(await derived.read(tenantId, siteId)).toEqual({ areas: [], boundarySets: [] });
      const checkedAt = new Date().toISOString();
      const report = {
        tenantId,
        siteId,
        agentId,
        cameraId,
        registryId,
        status: 'ready',
        calibrationVersion: 1,
        topologyCursor: '1',
        streamVariant: 'hd_ai',
        checkedAt,
        errors: [],
        warnings: [],
        ruleReadiness: [
          ...lines.map((line) => ({
            ruleId: line.rule.ruleId,
            geometryId: line.id,
            intent: 'entry_line',
            status: 'ready',
            supportedMetricKinds: ['line_crossing'],
            errors: [],
            warnings: [],
          })),
          {
            ruleId: polygon.rule.ruleId,
            geometryId: polygon.id,
            intent: 'count_zone',
            status: 'ready',
            supportedMetricKinds: ['count'],
            errors: [],
            warnings: [],
          },
        ],
      };
      await readinessService.ingest(tenantId, report);
      expect(await derived.read(tenantId, siteId)).toEqual({ areas: [], boundarySets: [] });
      await readinessService.ingest(tenantId, {
        ...report,
        appliedAt: new Date(Date.now() - 1000).toISOString(),
        processorGeneration: 'controlled-test-generation-1',
      });
      const first = await derived.read(tenantId, siteId);
      expect(first.areas).toHaveLength(1);
      expect(first.areas[0]).toMatchObject({ areaId: polygon.id, calibrationVersion: 1 });
      expect(first.boundarySets.map((set) => set.scope.kind).sort()).toEqual([
        'floor',
        'named_area',
      ]);
      for (const set of first.boundarySets) {
        expect(set.assignments).toHaveLength(3);
        expect(new Set(set.assignments.map((item) => item.boundaryId)).size).toBe(3);
        expect(set.assignments.some((item) => item.boundaryId === lines[3].id)).toBe(false);
      }
      await calibrationService.saveDraft(tenantId, registryId, {
        ...draft,
        perimeterPolygons: [{ ...polygon, name: 'Renamed area' }],
      });
      const replacement = await calibrationService.publishDraft(tenantId, registryId);
      expect(replacement.data.calibrationVersion).toBe(2);
      await readinessService.ingest(tenantId, { ...report, calibrationVersion: 2 });
      expect(await derived.read(tenantId, siteId)).toEqual(first);
      await readinessService.ingest(tenantId, {
        ...report,
        calibrationVersion: 2,
        appliedAt: new Date().toISOString(),
        checkedAt: new Date().toISOString(),
        processorGeneration: 'controlled-test-generation-2',
      });
      const second = await derived.read(tenantId, siteId);
      expect(second.areas[0]).toMatchObject({ label: 'Renamed area', calibrationVersion: 2 });
      expect(await derived.read('tenant-b', siteId)).toEqual({ areas: [], boundarySets: [] });
      await cameras.updateOne({ tenantId, id: registryId }, { $set: { siteId: 'site-b' } });
      expect(await derived.read(tenantId, siteId)).toEqual({ areas: [], boundarySets: [] });
      expect(await derived.read(tenantId, 'site-b')).toEqual({ areas: [], boundarySets: [] });
      expect(await calibrations.countDocuments({ tenantId, status: 'published' })).toBe(2);
    } finally {
      if (priorFallback === undefined)
        delete process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;
      else process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = priorFallback;
      // Only the uniquely named database allocated by this test is removed.
      await connection.dropDatabase();
      await connection.close();
    }
  }, 60_000);
});
