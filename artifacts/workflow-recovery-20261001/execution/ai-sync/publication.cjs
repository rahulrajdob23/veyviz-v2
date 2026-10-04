'use strict';
const { product, randomUUID, freePort, tcpOwner } = require('./runtime.cjs');
async function prepare(connection, tenantId, cleanup) {
  const models = {};
  function model(key, file, name, schemaName = name.replace(/Entity$/, 'Schema')) {
    const exports = product('topology', `models/${file}.js`);
    models[key] = connection.model(exports[name].name, exports[schemaName]);
  }
  model('sites', 'site.model', 'SiteEntity'); model('zones', 'zone.model', 'ZoneEntity');
  model('cameras', 'camera.model', 'CameraEntity'); model('agents', 'agent.model', 'AgentEntity');
  model('calibrations', 'camera-calibration.model', 'CameraCalibrationEntity');
  model('frames', 'camera-calibration-frame.model', 'CameraCalibrationFrameEntity');
  model('criteria', 'ai-rule-criteria.model', 'AiRuleCriteriaEntity');
  model('taxonomyFences', 'taxonomy-fence.model', 'TaxonomyFenceEntity');
  model('events', 'topology-sync-event.model', 'TopologySyncEventEntity');
  model('counters', 'sync-counter.model', 'SyncCounterEntity'); model('reports', 'ai-sync-report.model', 'AiSyncReportEntity');
  for (const [key, name] of [['geometries', 'DrawingGeometryRevisionEntity'], ['bindings', 'MeasurementBindingRevisionEntity'], ['rules', 'DrawingRuleRevisionEntity'], ['projections', 'MeasurementConfigProjectionOutboxEntity']]) model(key, 'drawing-revisions.model', name);
  await Promise.all(Object.values(models).map((m) => m.init()));
  await models.sites.create({ tenantId, id: 'site-sync', name: 'Owned synchronization site' });
  const camera = (id, tenant = tenantId) => ({ tenantId: tenant, id, siteId: 'site-sync', agentId: 'floor-sync', cameraId: `video-${id}`, name: id, permitted: true, rtspUrl: 'rtsp://example.invalid/synthetic', enabledAiRuleIntents: ['queue_zone'] });
  await models.cameras.create([camera('camera-sync'), camera('camera-sibling'), camera('camera-foreign', 'foreign-sync-tenant')]);
  const { TopologySyncOutboxService } = product('topology', 'services/topology-sync-outbox.service.js');
  const { CameraCalibrationFramesService } = product('topology', 'services/camera-calibration-frames.service.js');
  const { AiRuleCriteriaService } = product('topology', 'services/ai-rule-criteria.service.js');
  const { DrawingRevisionsService } = product('topology', 'services/drawing-revisions.service.js');
  const { CameraCalibrationsService } = product('topology', 'services/camera-calibrations.service.js');
  const { MeasurementConfigDeliveryService } = product('topology', 'services/measurement-config-delivery.service.js');
  const { TaxonomyFenceService } = product('topology', 'services/taxonomy-fence.service.js');
  const { AnalyticsCoreController } = product('analytics', 'domains/analytics-core/analytics-core.controller.js');
  const { AnalyticsDomainService } = product('analytics', 'domains/analytics/analytics.service.js');
  const { MeasurementV2Service } = product('analytics', 'services/measurement-v2.service.js');
  const runtime = new MeasurementV2Service(connection);
  const port = await freePort(); process.env.ANALYTICS_SERVICE_HOST = '127.0.0.1'; process.env.ANALYTICS_SERVICE_PORT = String(port);
  // Only capabilities is exercised. Legacy/projection routes are not called; no fabricated responses.
  const app = await tcpOwner([AnalyticsCoreController], [{ provide: AnalyticsDomainService, useValue: {} }, { provide: MeasurementV2Service, useValue: runtime }], port);
  runtime.onModuleDestroy(); // No episode sweep is needed for capability-only proof.
  cleanup.push(() => app.close());
  const outbox = new TopologySyncOutboxService(models.events, models.counters, models.agents);
  const taxonomy = new TaxonomyFenceService(models.taxonomyFences, models.calibrations, models.rules, models.criteria, outbox);
  cleanup.push(() => taxonomy.onModuleDestroy());
  const frames = new CameraCalibrationFramesService(models.frames, models.cameras);
  const criteria = new AiRuleCriteriaService(models.criteria, models.cameras, models.calibrations, outbox, taxonomy);
  const delivery = new MeasurementConfigDeliveryService(models.projections); cleanup.push(() => delivery.onModuleDestroy());
  const drawing = new DrawingRevisionsService(models.geometries, models.bindings, models.rules, models.criteria, models.projections, models.cameras, models.calibrations, models.counters, outbox, delivery, taxonomy);
  const owner = new CameraCalibrationsService(models.calibrations, models.cameras, frames, outbox, criteria, models.agents, models.zones, drawing, taxonomy);
  const captured = await frames.create(tenantId, 'camera-sync', { streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false, capturedAt: new Date().toISOString(), mimeType: 'image/png', imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64') });
  // Header-only image is a sync fixture, never video decode or inference proof.
  let expectedDraftUpdatedAt = null;
  async function publish(version, identitySuffix = '') {
    const input = {
      frame: { sourceFrameId: captured.data.frameId, frameHash: captured.data.frameHash, streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false },
      entranceLines: [], ignoreRegions: [],
      perimeterPolygons: [{ id: 'shared-sync', name: 'Shared queue', areaType: 'queue', points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.1 }, { x: 0.6, y: 0.6 }], rule: { ruleId: `queue-sync${identitySuffix}`, intent: 'queue_zone', objectClass: 'person', countBehavior: 'count_latest' } }],
      drawingRuleSet: { schemaVersion: '2', bindings: ['queue_depth', 'occupancy'].map((measurementKind, i) => ({ measurementBindingId: `binding-${i}${identitySuffix}`, geometryId: 'shared-sync', intent: 'queue_zone', measurementKind, objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: i === 0, historyAnalyticsEnabled: i === 1, siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true })), rules: ['queue_depth', 'occupancy_count'].map((predicate, i) => ({ ruleId: `${i ? 'crowd-sync' : 'queue-sync'}${identitySuffix}`, geometryId: 'shared-sync', name: i ? 'Crowd rule' : 'Queue rule', measurementBindingIds: [`binding-${i}${identitySuffix}`], condition: { operator: 'all', predicates: [{ predicate, comparison: 'gte', value: version + (i ? 30 : 10) }] }, schedule: { mode: 'always_active', timezone: 'Asia/Kolkata', windows: [] }, episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 30, evidenceLossGraceSeconds: 15 }, enabled: true, reviewStatus: 'approved' })) },
      expectedDraftUpdatedAt,
    };
    const saved = await owner.saveDraft(tenantId, 'camera-sync', input); expectedDraftUpdatedAt = saved.data.audit.updatedAt;
    const result = await owner.publishDraft(tenantId, 'camera-sync', {}, {}, { expectedDraftUpdatedAt, publishRequestId: `sync-${randomUUID()}`, changeReason: 'isolated synchronization proof' });
    const latest = await models.events.findOne({ tenantId }).sort({ seq: -1 }).lean();
    const batch = await models.events.find({ tenantId, correlationId: latest.correlationId }).sort({ seq: 1 }).lean();
    return { result, cursor: String(latest.seq), batch, revision: `calibration_${result.data.calibrationVersion}` };
  }
  return { models, owner, publish, taxonomy };
}
module.exports = { prepare };
