import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { MeasurementConfigDeliveryService } from './measurement-config-delivery.service';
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
import { TaxonomyFenceService } from './taxonomy-fence.service';
import { TaxonomyFenceEntity, TaxonomyFenceSchema } from '../models/taxonomy-fence.model';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { DerivedMeasurementConfigurationService } from './derived-measurement-configuration.service';
import { DrawingRevisionsService } from './drawing-revisions.service';
import {
  DrawingGeometryRevisionEntity,
  DrawingGeometryRevisionSchema,
  MeasurementBindingRevisionEntity,
  MeasurementBindingRevisionSchema,
  DrawingRuleRevisionEntity,
  DrawingRuleRevisionSchema,
  MeasurementConfigProjectionOutboxEntity,
  MeasurementConfigProjectionOutboxSchema,
} from '../models/drawing-revisions.model';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('canonical complete publication with real Mongo', () => {
  it('atomically publishes two rules on one geometry with a durable projection and exact receipt', async () => {
    const connection = await createConnection(uri!, {
      dbName: `drawing_v2_${randomUUID().replaceAll('-', '')}`,
    }).asPromise();
    const flagNames = [
      'MEASUREMENT_V2_INGEST_ENABLED',
      'MEASUREMENT_V2_COUNT_ONLY_ENABLED',
      'MEASUREMENT_V2_REDIS_INGEST_ENABLED',
      'MEASUREMENT_V2_RULE_ENGINE_MODE',
      'MEASUREMENT_V2_TENANT_ALLOWLIST',
      'TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK',
      'INTERNAL_SERVICE_TOKEN',
      'INTERNAL_SERVICE_TOKEN_FILE',
      'INTERNAL_SERVICE_TLS_ENABLED',
      'ANALYTICS_SERVICE_HOST',
      'ANALYTICS_SERVICE_PORT',
    ];
    const previous = new Map(flagNames.map((key) => [key, process.env[key]]));
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'false';
    process.env.MEASUREMENT_V2_REDIS_INGEST_ENABLED = 'false';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'tenant-v2';
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'false';
    let tcpOwner: Awaited<ReturnType<typeof NestFactory.createMicroservice>> | undefined;
    let delivery: MeasurementConfigDeliveryService | undefined;
    try {
      const cameras = connection.model(CameraEntity.name, CameraSchema);
      const agents = connection.model(AgentEntity.name, AgentSchema);
      const zones = connection.model(ZoneEntity.name, ZoneSchema);
      const calibrations = connection.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
      const frames = connection.model(
        CameraCalibrationFrameEntity.name,
        CameraCalibrationFrameSchema,
      );
      const criteria = connection.model(AiRuleCriteriaEntity.name, AiRuleCriteriaSchema);
      const events = connection.model(TopologySyncEventEntity.name, TopologySyncEventSchema);
      const counters = connection.model(SyncCounterEntity.name, SyncCounterSchema);
      const geometries = connection.model(
        DrawingGeometryRevisionEntity.name,
        DrawingGeometryRevisionSchema,
      );
      const bindings = connection.model(
        MeasurementBindingRevisionEntity.name,
        MeasurementBindingRevisionSchema,
      );
      const rules = connection.model(DrawingRuleRevisionEntity.name, DrawingRuleRevisionSchema);
      const projections = connection.model(
        MeasurementConfigProjectionOutboxEntity.name,
        MeasurementConfigProjectionOutboxSchema,
      );
      await Promise.all(
        [
          cameras,
          agents,
          zones,
          calibrations,
          frames,
          criteria,
          events,
          counters,
          geometries,
          bindings,
          rules,
          projections,
        ].map((model) => model.init()),
      );
      await cameras.create({
        id: 'camera-v2',
        tenantId: 'tenant-v2',
        siteId: 'site-v2',
        agentId: 'floor-v2',
        cameraId: 'video-v2',
        name: 'Isolated V2 camera',
        permitted: true,
        rtspUrl: 'rtsp://example.invalid/v2',
        enabledAiRuleIntents: ['queue_zone'],
      });
      const outbox = new TopologySyncOutboxService(events, counters, agents);
      const framesOwner = new CameraCalibrationFramesService(frames, cameras, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);
      const criteriaOwner = new AiRuleCriteriaService(criteria, cameras, calibrations, outbox, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
      // Actual Analytics controller/owner, real Mongo, and actual TCP client/drainer.
      // The unused legacy Analytics domain is stubbed; the command under test is real.
      const {
        MeasurementConfigProjectionEntity,
        MeasurementConfigProjectionSchema,
      } = require('../../../analytics/dist/models/measurement-v2.model');
      const {
        MeasurementConfigProjectionService,
      } = require('../../../analytics/dist/services/measurement-config-projection.service');
      const {
        AnalyticsCoreController,
      } = require('../../../analytics/dist/domains/analytics-core/analytics-core.controller');
      const {
        AnalyticsDomainService,
      } = require('../../../analytics/dist/domains/analytics/analytics.service');
      const acceptedProjections = connection.model(
        MeasurementConfigProjectionEntity.name,
        MeasurementConfigProjectionSchema,
      );
      const projectionOwner = new MeasurementConfigProjectionService(acceptedProjections);
      await projectionOwner.onModuleInit();
      const {
        MeasurementV2Service,
      } = require('../../../analytics/dist/services/measurement-v2.service');
      const measurementRuntime = new MeasurementV2Service(connection);
      const portProbe = createServer();
      await new Promise<void>((resolve) => portProbe.listen(0, '127.0.0.1', resolve));
      const port = (portProbe.address() as { port: number }).port;
      await new Promise<void>((resolve, reject) =>
        portProbe.close((error) => (error ? reject(error) : resolve())),
      );
      process.env.INTERNAL_SERVICE_TOKEN = `isolated-${randomUUID()}`;
      delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
      process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
      process.env.ANALYTICS_SERVICE_HOST = '127.0.0.1';
      process.env.ANALYTICS_SERVICE_PORT = String(port);
      class IsolatedProjectionModule {}
      Module({
        controllers: [AnalyticsCoreController],
        providers: [
          { provide: AnalyticsDomainService, useValue: {} },
          { provide: MeasurementConfigProjectionService, useValue: projectionOwner },
          { provide: MeasurementV2Service, useValue: measurementRuntime },
        ],
      })(IsolatedProjectionModule);
      tcpOwner = await NestFactory.createMicroservice(IsolatedProjectionModule, {
        transport: Transport.TCP,
        options: { host: '127.0.0.1', port },
        logger: false,
      });
      await tcpOwner.listen();
      measurementRuntime.onModuleDestroy(); // Deterministic manually driven episode sweeps in this fixture.
      delivery = new MeasurementConfigDeliveryService(projections);
      const drawing = new DrawingRevisionsService(
        geometries,
        bindings,
        rules,
        criteria,
        projections,
        cameras,
        calibrations,
        counters,
        outbox,
        delivery,
       undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
      const owner = new CameraCalibrationsService(
        calibrations,
        cameras,
        framesOwner,
        outbox,
        criteriaOwner,
        agents,
        zones,
        drawing,
       undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
      const captured = await framesOwner.create('tenant-v2', 'camera-v2', {
        streamVariant: 'hd_ai',
        width: 640,
        height: 360,
        rotationDegrees: 0,
        mirrored: false,
        capturedAt: new Date().toISOString(),
        mimeType: 'image/png',
        imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString(
          'base64',
        ),
      });
      const input = {
        frame: {
          sourceFrameId: captured.data.frameId,
          frameHash: captured.data.frameHash,
          streamVariant: 'hd_ai',
          width: 640,
          height: 360,
          rotationDegrees: 0,
          mirrored: false,
        },
        entranceLines: [],
        ignoreRegions: [],
        perimeterPolygons: [
          {
            id: 'shared-v2',
            name: 'Shared queue',
            areaType: 'queue',
            points: [
              { x: 0.1, y: 0.1 },
              { x: 0.6, y: 0.1 },
              { x: 0.6, y: 0.6 },
            ],
            rule: {
              ruleId: 'queue-v2',
              intent: 'queue_zone',
              objectClass: 'person',
              countBehavior: 'count_latest',
            },
          },
        ],
        drawingRuleSet: {
          schemaVersion: '2',
          bindings: ['queue_depth', 'occupancy'].map((measurementKind, index) => ({
            measurementBindingId: `binding-${index}`,
            geometryId: 'shared-v2',
            intent: 'queue_zone',
            measurementKind,
            objectClass: 'person',
            requiredCapabilities: [],
            currentAnalyticsEnabled: index === 0,
            historyAnalyticsEnabled: index === 1,
            siteOccupancyContribution: false,
            freshnessThresholdSeconds: 30,
            enabled: true,
          })),
          rules: ['queue_depth', 'occupancy_count'].map((predicate, index) => ({
            ruleId: index === 0 ? 'queue-v2' : 'crowd-v2',
            geometryId: 'shared-v2',
            name: index === 0 ? 'Queue rule' : 'Crowd rule',
            measurementBindingIds: [`binding-${index}`],
            condition: {
              operator: 'all',
              predicates: [{ predicate, comparison: 'gte', value: index === 0 ? 10 : 33 }],
            },
            schedule: { mode: 'always_active', timezone: 'Asia/Kolkata', windows: [] },
            episodePolicy: {
              clearDurationSeconds: 0,
              cooldownSeconds: 30,
              evidenceLossGraceSeconds: 15,
            },
            enabled: true,
            reviewStatus: 'approved',
          })),
        },
        expectedDraftUpdatedAt: null,
      };
      const unsupported: any = structuredClone(input);
      unsupported.drawingRuleSet.rules[0].condition.predicates = [
        { predicate: 'individual_dwell', minimumSubjects: 1, minimumDwellSeconds: 60 },
      ];
      const unsupportedSaved = await owner.saveDraft('tenant-v2', 'camera-v2', unsupported);
      await expect(
        owner.publishDraft(
          'tenant-v2',
          'camera-v2',
          {},
          {},
          {
            expectedDraftUpdatedAt: unsupportedSaved.data.audit.updatedAt,
            publishRequestId: 'unsupported-dwell-v2',
          },
        ),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          reason: 'unsupported_evidence',
          commissioningDiagnostics: [{
            code: 'drawing_predicate_unsupported',
            severity: 'error',
            path: ['drawingRuleSet', 'rules', '0', 'condition', 'predicates', '0'],
            message: expect.stringContaining('individual_dwell'),
          }],
        },
      });
      expect(await calibrations.countDocuments({ status: 'published' })).toBe(0);
      expect(await projections.countDocuments()).toBe(0);
      expect(
        (await calibrations.findOne({ status: 'draft' }).lean())!.lastPublishedRequestId,
      ).toBeUndefined();
      const saved = await owner.saveDraft('tenant-v2', 'camera-v2', {
        ...input,
        expectedDraftUpdatedAt: unsupportedSaved.data.audit.updatedAt,
      });
      const request = {
        expectedDraftUpdatedAt: saved.data.audit.updatedAt,
        publishRequestId: 'complete-set-v2',
        changeReason: 'isolated full-set regression',
      };
      const published = await owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, request);
      expect(published.data.calibrationVersion).toBe(1);
      expect(await geometries.countDocuments()).toBe(1);
      expect(await bindings.countDocuments({ active: true })).toBe(2);
      expect(await rules.countDocuments({ active: true })).toBe(2);
      const projection = await projections.findOne().lean();
      expect(projection!.projection.rules.map((rule) => rule.ruleId).sort()).toEqual([
        'crowd-v2',
        'queue-v2',
      ]);
      expect(new Set(Object.values(projection!.projection.geometryRevisionIdByRuleId)).size).toBe(
        1,
      );
      expect(await owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, request)).toEqual(
        published,
      );
      expect(await projections.countDocuments()).toBe(1);
      expect(await calibrations.countDocuments({ status: 'published' })).toBe(1);
      await delivery.drain();
      expect((await projections.findOne().lean())!.deliveryStatus).toBe('accepted');
      expect((await projectionOwner.read('tenant-v2', 'camera-v2')).rules).toHaveLength(2);
      // Simulate a lost ACK after the Analytics commit: replay the exact durable row.
      await projections.updateOne({ projectionSeq: 1 }, { $unset: { deliveredAt: 1 } });
      await delivery.drain();
      expect((await projections.findOne().lean())!.deliveryStatus).toBe('duplicate');
      expect(await acceptedProjections.countDocuments()).toBe(1);
      const cold = await createConnection(uri!, { dbName: connection.name }).asPromise();
      try {
        const coldCalibration = cold.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
        expect(
          (await coldCalibration.findOne({ status: 'published' }).lean())!.drawingRuleSet,
        ).toEqual(published.data.drawingRuleSet);
      } finally {
        await cold.close();
      }
      await expect(drawing.deactivateRule('tenant-v2', 'camera-v2', 'crowd-v2')).rejects.toThrow(
        'reviewed complete Drawing',
      );
      const changed = await owner.saveDraft('tenant-v2', 'camera-v2', {
        ...input,
        expectedDraftUpdatedAt: saved.data.audit.updatedAt,
      });
      const secondRequest = {
        expectedDraftUpdatedAt: changed.data.audit.updatedAt,
        publishRequestId: 'second-set-v2',
      };
      const create = jest
        .spyOn(projections, 'create')
        .mockRejectedValueOnce(new Error('isolated projection insertion fault') as never);
      await expect(
        owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, secondRequest),
      ).rejects.toThrow('isolated projection insertion fault');
      create.mockRestore();
      expect(await projections.countDocuments()).toBe(1);
      expect(await calibrations.countDocuments({ status: 'published' })).toBe(1);
      expect(await geometries.countDocuments()).toBe(1);
      expect(await rules.countDocuments({ active: true })).toBe(2);
      const race = await Promise.allSettled([
        owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, secondRequest),
        owner.publishDraft(
          'tenant-v2',
          'camera-v2',
          {},
          {},
          { ...secondRequest, publishRequestId: 'different-key-v2' },
        ),
      ]);
      expect(race.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await projections.countDocuments()).toBe(2);
      const empty = await owner.saveDraft('tenant-v2', 'camera-v2', {
        ...input,
        perimeterPolygons: [],
        drawingRuleSet: { schemaVersion: '2', bindings: [], rules: [] },
        expectedDraftUpdatedAt: changed.data.audit.updatedAt,
      });
      process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'shadow';
      const emptyRequest = {
        expectedDraftUpdatedAt: empty.data.audit.updatedAt,
        publishRequestId: 'empty-set-v2',
      };
      await expect(
        owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, emptyRequest),
      ).rejects.toMatchObject({
        status: 503,
        response: {
          reason: 'runtime_unavailable',
          commissioningDiagnostics: [{
            code: 'drawing_handoff_disabled',
            severity: 'error',
            path: ['drawingRuleSet'],
          }],
        },
      });
      expect(await projections.countDocuments()).toBe(2);
      process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
      await owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, emptyRequest);
      const emptyProjection = await projections.findOne().sort({ projectionSeq: -1 }).lean();
      expect(emptyProjection!.projection.bindings).toEqual([]);
      expect(emptyProjection!.projection.rules).toEqual([]);
      expect(await rules.countDocuments({ active: true })).toBe(0);
      expect(await rules.countDocuments({ withdrawn: true })).toBe(4);
      const resurrect = await owner.saveDraft('tenant-v2', 'camera-v2', {
        ...input,
        expectedDraftUpdatedAt: empty.data.audit.updatedAt,
      });
      await expect(
        owner.publishDraft(
          'tenant-v2',
          'camera-v2',
          {},
          {},
          {
            expectedDraftUpdatedAt: resurrect.data.audit.updatedAt,
            publishRequestId: 'resurrect-v2',
          },
        ),
      ).rejects.toThrow('cannot be resurrected');
      expect(await projections.countDocuments()).toBe(3);
      await delivery.drain();
      expect((await projectionOwner.read('tenant-v2', 'camera-v2')).rules).toEqual([]);
      expect((await projections.findOne({ projectionSeq: 3 }).lean())!.deliveryStatus).toBe(
        'accepted',
      );
      await owner.deletePublished('tenant-v2', 'camera-v2');
      expect(await owner.publishDraft('tenant-v2', 'camera-v2', {}, {}, request)).toEqual(
        published,
      );
      await delivery.drain();
      expect((await projectionOwner.read('tenant-v2', 'camera-v2')).rules).toEqual([]);
      expect((await projections.findOne({ projectionSeq: 4 }).lean())!.deliveryStatus).toBe(
        'accepted',
      );
    } finally {
      await delivery?.onModuleDestroy();
      await tcpOwner?.close();
      await connection.dropDatabase();
      await connection.close();
      for (const [key, value] of previous)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  }, 30_000);
});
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
      const frameService = new CameraCalibrationFramesService(frames, cameras, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);
      const outbox = new TopologySyncOutboxService(events, counters, agents);
      const taxonomyModel = connection.model(TaxonomyFenceEntity.name, TaxonomyFenceSchema);
      const taxonomyRules = connection.model(DrawingRuleRevisionEntity.name, DrawingRuleRevisionSchema);
      const taxonomyCriteria = connection.model(AiRuleCriteriaEntity.name, AiRuleCriteriaSchema);
      await Promise.all([taxonomyModel, taxonomyRules, taxonomyCriteria].map(model => model.init()));
      const taxonomyOwner = new TaxonomyFenceService(
        taxonomyModel, calibrations, taxonomyRules, taxonomyCriteria, outbox,
      );
      // The authority fence is real Mongo; only the external Alerts catalog transport is isolated.
      const taxonomyRead = jest.spyOn(taxonomyOwner as any, 'sendAlerts').mockResolvedValue([
        { key: 'type-queue-rule', enabled: true, scope: { siteIds: [siteId] } },
        { key: 'type-crowd-rule', enabled: true, scope: { siteIds: [siteId] } },
      ]);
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
         undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never),
        agents,
        zones,
       undefined, taxonomyOwner, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
      const readinessService = new CameraCalibrationReadinessService(
        receipts,
        cameras,
        calibrations,
        events,
        connection.model(AiRuleCriteriaEntity.name, AiRuleCriteriaSchema),
      );
      const derived = new DerivedMeasurementConfigurationService(
        cameras,
        calibrations,
        receipts,
        agents,
        zones,
        connection.model(MeasurementConfigProjectionOutboxEntity.name, MeasurementConfigProjectionOutboxSchema),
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
      const currentDraft = (await calibrationService.getForCamera(tenantId, registryId)).data
        .draft!;
      const reviewed = {
        expectedDraftUpdatedAt: currentDraft.audit.updatedAt,
        publishRequestId: 'measurement-publication-1',
      };
      await expect(
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, {
          ...reviewed,
          expectedDraftUpdatedAt: savedDraft.data.audit.updatedAt,
        }),
      ).rejects.toThrow('Drawing draft changed');
      const identical = await Promise.all([
        calibrationService.publishDraft(
          tenantId,
          registryId,
          {
            actorId: 'operator-a',
          },
          undefined,
          reviewed,
        ),
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, reviewed),
      ]);
      const published = identical[0];
      expect(identical[1]).toEqual(published);
      expect(published.data.calibrationVersion).toBe(1);
      expect(published.data.frame.sourceFrameId).toBe(created.data.frameId);
      expect(
        (await calibrationService.publishDraft(tenantId, registryId, {}, undefined, reviewed)).data
          .calibrationVersion,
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
        checkedAt: new Date(Date.parse(checkedAt) + 1).toISOString(),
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
      let replacementDraft = await calibrationService.saveDraft(tenantId, registryId, {
        ...draft,
        perimeterPolygons: [{ ...polygon, name: 'Renamed area' }],
      });
      let begin!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
        begin = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const validationGate = jest
        .spyOn(calibrationService as any, 'assertMeasurementTargets')
        .mockImplementationOnce(async () => {
          begin();
          await gate;
        });
      const losingPublication = calibrationService.publishDraft(
        tenantId,
        registryId,
        {},
        undefined,
        {
          expectedDraftUpdatedAt: replacementDraft.data.audit.updatedAt,
          publishRequestId: 'publication-loses-to-save',
        },
      );
      const losingAssertion = expect(losingPublication).rejects.toThrow('Drawing draft changed');
      await started;
      replacementDraft = await calibrationService.saveDraft(tenantId, registryId, {
        ...draft,
        perimeterPolygons: [{ ...polygon, name: 'Renamed area' }],
        expectedDraftUpdatedAt: replacementDraft.data.audit.updatedAt,
      });
      release();
      await losingAssertion;
      validationGate.mockRestore();
      const replacementReview = {
        expectedDraftUpdatedAt: replacementDraft.data.audit.updatedAt,
        publishRequestId: 'measurement-publication-2',
      };
      const priorEvents = await events.countDocuments({ tenantId });
      const rebindFailure = jest
        .spyOn((calibrationService as any).aiRuleCriteria, 'rebindForPublishedCalibration')
        .mockRejectedValueOnce(new Error('injected criteria failure'));
      await expect(
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, replacementReview),
      ).rejects.toThrow('injected criteria failure');
      rebindFailure.mockRestore();
      expect(await calibrations.countDocuments({ tenantId, status: 'published' })).toBe(1);
      expect(await events.countDocuments({ tenantId })).toBe(priorEvents);
      const outboxFailure = jest
        .spyOn(outbox, 'appendCameraCalibrationUpsert')
        .mockRejectedValueOnce(new Error('injected outbox failure'));
      await expect(
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, replacementReview),
      ).rejects.toThrow('injected outbox failure');
      outboxFailure.mockRestore();
      expect(await calibrations.countDocuments({ tenantId, status: 'published' })).toBe(1);
      expect(await events.countDocuments({ tenantId })).toBe(priorEvents);
      const competing = await Promise.allSettled([
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, replacementReview),
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, {
          ...replacementReview,
          publishRequestId: 'same-token-other-key',
        }),
      ]);
      expect(competing.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(competing.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const winnerIndex = competing[0].status === 'fulfilled' ? 0 : 1;
      const winningReview = {
        ...replacementReview,
        publishRequestId:
          winnerIndex === 0 ? replacementReview.publishRequestId : 'same-token-other-key',
      };
      const replacement = (competing[winnerIndex] as PromiseFulfilledResult<typeof published>)
        .value;
      const retry = await calibrationService.publishDraft(
        tenantId,
        registryId,
        {},
        undefined,
        reviewed,
      );
      expect(retry).toEqual(published);
      await expect(
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, {
          ...reviewed,
          changeReason: 'altered accepted request',
        }),
      ).rejects.toThrow('different reviewed draft');
      const unavailableDraft = jest
        .spyOn(calibrationService as any, 'findDraft')
        .mockRejectedValue(new Error('draft reader unavailable'));
      const receiptRead = await calibrationService.getForCamera(
        tenantId,
        registryId,
        reviewed.publishRequestId,
      );
      expect(receiptRead.data.publication?.result).toEqual(published.data);
      expect(
        await calibrationService.publishDraft(tenantId, registryId, {}, undefined, reviewed),
      ).toEqual(published);
      expect(unavailableDraft).not.toHaveBeenCalled();
      unavailableDraft.mockRestore();
      await expect(
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, {
          ...reviewed,
          expectedDraftUpdatedAt: replacementDraft.data.audit.updatedAt,
        }),
      ).rejects.toThrow('different reviewed draft');
      expect(replacement.data.calibrationVersion).toBe(2);
      const replacementPublication = await events
        .findOne({
          tenantId,
          entityId: replacement.data.id,
          type: 'topology.cameraCalibration.upsert',
        })
        .lean();
      const replacementCursor = String(replacementPublication!.seq);
      await readinessService.ingest(tenantId, {
        ...report,
        calibrationVersion: 2,
        topologyCursor: replacementCursor,
      });
      expect(await derived.read(tenantId, siteId)).toEqual(first);
      await readinessService.ingest(tenantId, {
        ...report,
        calibrationVersion: 2,
        topologyCursor: replacementCursor,
        appliedAt: new Date().toISOString(),
        checkedAt: new Date(Date.now() + 1).toISOString(),
        processorGeneration: 'controlled-test-generation-2',
      });
      const second = await derived.read(tenantId, siteId);
      expect(second.areas[0]).toMatchObject({ label: 'Renamed area', calibrationVersion: 2 });
      const binding = (id: string, measurementKind: string) => ({
        measurementBindingId: id,
        geometryId: polygon.id,
        measurementKind,
        intent: 'queue_zone',
        objectClass: 'person',
        requiredCapabilities: [],
        currentAnalyticsEnabled: true,
        historyAnalyticsEnabled: false,
        siteOccupancyContribution: false,
        freshnessThresholdSeconds: 30,
        enabled: true,
      });
      const rule = (id: string, bindingId: string, predicate: string, value: number) => ({
        ruleId: id,
        geometryId: polygon.id,
        name: id,
        measurementBindingIds: [bindingId],
        condition: { operator: 'all', predicates: [{ predicate, comparison: 'gte', value }] },
        schedule: { mode: 'always_active', timezone: 'Asia/Kolkata', windows: [] },
        episodePolicy: {
          clearDurationSeconds: 10,
          cooldownSeconds: 30,
          evidenceLossGraceSeconds: 5,
        },
        enabled: true,
        reviewStatus: 'review_required',
        alertTypeKey: `type-${id}`,
        severityOverride: 'high',
      });
      const drawingRuleSet = {
        schemaVersion: '2',
        bindings: [binding('queue-binding', 'queue_depth'), binding('crowd-binding', 'occupancy')],
        rules: [
          rule('queue-rule', 'queue-binding', 'queue_depth', 12),
          rule('crowd-rule', 'crowd-binding', 'occupancy_count', 27),
        ],
      };
      taxonomyRead.mockResolvedValueOnce([]);
      await expect(calibrationService.saveDraft(tenantId, registryId, {
        ...draft,
        drawingRuleSet,
        expectedDraftUpdatedAt: replacementDraft.data.audit.updatedAt,
      })).rejects.toThrow('does not exist for this tenant');
      expect(await taxonomyModel.countDocuments({ tenantId })).toBe(0);
      const envelopeDraft = await calibrationService.saveDraft(tenantId, registryId, {
        ...draft,
        drawingRuleSet,
        expectedDraftUpdatedAt: replacementDraft.data.audit.updatedAt,
      });
      expect(envelopeDraft.data.drawingRuleSet).toEqual(drawingRuleSet);
      expect(taxonomyRead).toHaveBeenLastCalledWith('alert-types.list', { tenantId });
      const persistedFences = await taxonomyModel.find({ tenantId }).lean();
      expect(persistedFences).toHaveLength(2);
      expect(persistedFences.every(row => row.revision === 1 && !row.pendingOperationId)).toBe(true);
      const coldConnection = await createConnection(uri!, { dbName }).asPromise();
      try {
        const coldCalibrations = coldConnection.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
        const coldCameras = coldConnection.model(CameraEntity.name, CameraSchema);
        const coldCriteria = new AiRuleCriteriaService(
          coldConnection.model(AiRuleCriteriaEntity.name, AiRuleCriteriaSchema),
          coldCameras,
          coldCalibrations,
          outbox,
        );
        const coldService = new CameraCalibrationsService(
          coldCalibrations,
          coldCameras,
          {} as any,
          {} as any,
          coldCriteria,
         undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
        const cold = await coldService.getForCamera(tenantId, registryId);
        expect(cold.data.draft?.drawingRuleSet).toEqual(drawingRuleSet);
        expect(cold.data.published?.calibrationVersion).toBe(2);
      } finally {
        await coldConnection.close();
      }
      const envelopeEventCount = await events.countDocuments({ tenantId });
      await expect(
        calibrationService.publishDraft(
          tenantId,
          registryId,
          {},
          {
            'type-queue-rule': { key: 'type-queue-rule', enabled: true },
            'type-crowd-rule': { key: 'type-crowd-rule', enabled: true },
          },
          {
            expectedDraftUpdatedAt: envelopeDraft.data.audit.updatedAt,
            publishRequestId: 'v2-semantics-held',
          },
        ),
      ).rejects.toThrow('Canonical Drawing publication owner is unavailable');
      expect(await events.countDocuments({ tenantId })).toBe(envelopeEventCount);
      expect(await calibrations.countDocuments({ tenantId, status: 'published' })).toBe(2);
      await expect(
        calibrationService.saveDraft(tenantId, registryId, {
          ...draft,
          expectedDraftUpdatedAt: envelopeDraft.data.audit.updatedAt,
        }),
      ).rejects.toThrow('complete V2 rule set');
      expect(await derived.read('tenant-b', siteId)).toEqual({ areas: [], boundarySets: [] });
      await cameras.updateOne({ tenantId, id: registryId }, { $set: { siteId: 'site-b' } });
      expect(await derived.read(tenantId, siteId)).toEqual({ areas: [], boundarySets: [] });
      expect(await derived.read(tenantId, 'site-b')).toEqual({ areas: [], boundarySets: [] });
      expect(await calibrations.countDocuments({ tenantId, status: 'published' })).toBe(2);
      await calibrationService.deletePublished(tenantId, registryId);
      const eventsAfterDelete = await events.countDocuments({ tenantId });
      expect(
        await calibrationService.publishDraft(tenantId, registryId, {}, undefined, winningReview),
      ).toEqual(replacement);
      expect(await events.countDocuments({ tenantId })).toBe(eventsAfterDelete);
      expect(await calibrations.countDocuments({ tenantId, status: 'published' })).toBe(1);
      expect(
        (await calibrations.findOne({ tenantId, id: replacement.data.id }).lean())?.status,
      ).toBe('deleted');
      process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'true';
      await expect(
        calibrationService.publishDraft(tenantId, registryId, {}, undefined, reviewed),
      ).rejects.toThrow('requires MongoDB transaction support');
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
