import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import { AlertIncidentEntity, AlertIncidentSchema } from './models/alert-incident.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
// Executed only by the Cloud Build qualification job with its supplied MongoDB URI.
(uri ? it : it.skip)('proves persisted facet intersections, cursor ties, triage and tenant/camera isolation', async () => {
  const connection = await createConnection(uri!, { dbName: 'veyviz_alerts_workspace_test' }).asPromise();
  const tenantId = `workspace-${randomUUID()}`, foreignTenant = `${tenantId}-foreign`;
  const incidents = connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
  const alerts = connection.model(AlertEntity.name, AlertSchema);
  const service = Object.assign(Object.create(AppService.prototype), { incidentModel: incidents, alertModel: alerts }) as AppService;
  const to = Math.floor(Date.now() / 5000) * 5000, from = to - 7200_000;
  const make = (id: string, extra: Record<string, unknown> = {}) => ({
    id, tenantId, activeMatchKey: `${tenantId}-${id}`, cameraId: 'camera-a', siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a',
    type: 'intrusion', severity: 'critical', severityRank: 4, category: 'suspicious', status: 'active', lifecycle: 'rule_episode',
    ruleId: `rule-${id}`, firstSeenAt: to - 1000, lastSeenAt: to - 1000, detectionCount: 2,
    listProjection: { latestEvent: { id: `event-${id}`, cameraId: 'camera-a', type: 'intrusion', ts: to - 1000, payload: {} } }, ...extra,
  });
  const query = { pagination: 'cursor' as const, page: 1, limit: 2, cameraIds: ['camera-a', 'camera-b'], from, to, projection: 'summary' as const };
  try {
    await incidents.insertMany([
      make('critical'), make('high', { severity: 'high', detectionCount: 3 }),
      make('operational', { category: 'operational', type: 'forklift' }),
      make('camera-b', { cameraId: 'camera-b', zoneId: 'zone-b', triageStatus: 'acknowledged' }),
      make('resolved', { triageStatus: 'resolved' }),
      make('old', { firstSeenAt: from - 20_000, lastSeenAt: from - 10_000 }),
      make('old-resolved', { lastSeenAt: from - 10_000, triageStatus: 'resolved' }),
      make('boundary', { lastSeenAt: to }), make('denied', { cameraId: 'camera-denied' }),
      make('foreign', { tenantId: foreignTenant }),
      make('unassigned', { zoneId: undefined, severity: 'low' }),
      make('literal-zone', { zoneId: 'unassigned', severity: 'low' }),
    ]);
    // Missing historical fields must have the same triage semantics as default 'new'.
    await incidents.collection.updateOne({ tenantId, id: 'critical' }, { $unset: { triageStatus: '', triageVersion: '' } });
    const selected = { ...query, category: 'suspicious', severity: 'critical', type: 'intrusion', topologyKind: 'zone' as const, topologyId: 'zone-a', triageStatus: 'new' as const };
    const queue = await service.listIncidents(selected, tenantId);
    const facets = await service.incidentFacets(selected, tenantId);
    expect(queue.data.map(row => row.incidentId)).toEqual(['critical']);
    expect(queue.meta.total).toBe(1);
    expect(facets).toMatchObject({ total: 1, detectionCount: 2, olderCriticalCount: 1, window: { from, to } });
    expect(facets.dimensions.severity).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'critical', count: 1, critical: 1 }), expect.objectContaining({ id: 'high', count: 1, high: 1 }),
    ]));
    expect(facets.dimensions.category).toEqual([expect.objectContaining({ id: 'suspicious', count: 1 })]);
    const typeFacets = await service.incidentFacets({ ...selected, category: undefined }, tenantId);
    expect(typeFacets.dimensions.type).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'intrusion', count: 1 }), expect.objectContaining({ id: 'forklift', count: 1 })]));
    const all = await service.incidentFacets(query, tenantId);
    expect(all.total).toBe(7);
    expect(all.dimensions.topology).toContainEqual(expect.objectContaining({ kind: 'zone', id: 'unassigned', unassigned: true, count: 1, low: 1 }));
    expect(all.dimensions.topology).toContainEqual(expect.objectContaining({ kind: 'zone', id: 'unassigned', unassigned: false, count: 1, low: 1 }));
    const missingZone = await service.listIncidents({ ...query, topologyKind: 'zone', topologyId: 'unassigned', topologyUnassigned: true }, tenantId);
    expect(missingZone.data.map(row => row.incidentId)).toEqual(['unassigned']);
    const literalZone = await service.listIncidents({ ...query, topologyKind: 'zone', topologyId: 'unassigned' }, tenantId);
    expect(literalZone.data.map(row => row.incidentId)).toEqual(['literal-zone']);
    expect((await service.incidentFacets({ ...query, cameraIds: [] }, tenantId)).total).toBe(0);
    expect((await service.listIncidents({ ...query, cameraId: 'camera-denied' }, tenantId)).meta.total).toBe(0);
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.listIncidents({ ...query, cursor }, tenantId);
      ids.push(...page.data.map(row => row.incidentId));
      cursor = page.meta.nextCursor ?? undefined;
    } while (cursor);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    const old = await service.listIncidents({ ...query, olderCritical: true }, tenantId);
    expect(old.data.map(row => row.incidentId)).toEqual(['old']);
    expect(old.meta.total).toBe(1);
    await alerts.insertMany([
      { id: 'boundary-event', tenantId, cameraId: 'camera-a', incidentId: 'boundary', dedupeKey: `${tenantId}-boundary`,
        ts: to - 500, type: 'intrusion', severity: 'critical', category: 'suspicious', status: 'new', payload: {} },
      { id: 'denied-event', tenantId, cameraId: 'camera-denied', incidentId: 'critical', dedupeKey: `${tenantId}-denied`,
        ts: to - 500, type: 'intrusion', severity: 'critical', category: 'suspicious', status: 'new', payload: {} },
      { id: 'foreign-event', tenantId: foreignTenant, cameraId: 'camera-a', incidentId: 'critical', dedupeKey: `${foreignTenant}-event`,
        ts: to - 500, type: 'intrusion', severity: 'critical', category: 'suspicious', status: 'new', payload: {} },
    ]);
    const drilldown = { ...query, view: 'incidents' as const, timeBasis: 'detection_event_time' as const };
    const eventQueue = await service.list(drilldown, tenantId);
    expect(eventQueue.data.map(row => 'incidentId' in row ? row.incidentId : undefined)).toEqual(['boundary']);
    const eventFacets = await service.incidentFacets(drilldown, tenantId);
    expect(eventFacets.total).toBe(1);
    expect(eventFacets.dimensions.type).toEqual([expect.objectContaining({ id: 'intrusion', count: 1 })]);
  } finally {
    await Promise.all([incidents.deleteMany({ tenantId: { $in: [tenantId, foreignTenant] } }), alerts.deleteMany({ tenantId: { $in: [tenantId, foreignTenant] } })]);
    await connection.close();
  }
}, 120_000);

const volumeRows = Number(process.env.ALERTS_WORKSPACE_VOLUME_ROWS ?? 0);
(uri && volumeRows >= 100_000 ? it : it.skip)('measures indexed keyset/facet reads across 100k+ historical incidents', async () => {
  const connection = await createConnection(uri!, { dbName: 'veyviz_alerts_workspace_volume_test' }).asPromise();
  const tenantId = `workspace-volume-${randomUUID()}`;
  const incidents = connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
  const alerts = connection.model(AlertEntity.name, AlertSchema);
  const service = Object.assign(Object.create(AppService.prototype), { incidentModel: incidents, alertModel: alerts }) as AppService;
  const to = Math.floor(Date.now() / 5000) * 5000;
  try {
    await incidents.init();
    expect((await incidents.collection.indexes()).some(index => index.name === 'alerts_incident_keyset_v1')).toBe(true);
    for (let offset = 0; offset < volumeRows; offset += 5000) {
      await incidents.insertMany(Array.from({ length: Math.min(5000, volumeRows - offset) }, (_, index) => {
        const n = offset + index;
        return { id: `incident-${n}`, tenantId, activeMatchKey: `${tenantId}-${n}`, cameraId: 'camera-a', siteId: 'site-a',
          ruleId: `rule-${n}`, type: `type-${n % 500}`, category: n % 2 ? 'operational' : 'suspicious', severity: ['critical', 'high', 'medium', 'low'][n % 4],
          severityRank: 4 - n % 4, status: 'active', lifecycle: 'rule_episode', firstSeenAt: to - n - 1000, lastSeenAt: to - n - 1000,
          detectionCount: 2, listProjection: { latestEvent: { id: `event-${n}`, cameraId: 'camera-a', type: `type-${n % 500}`, ts: to - n - 1000, payload: {} } } };
      }), { ordered: false });
    }
    const query = { pagination: 'cursor' as const, page: 1, limit: 50, projection: 'summary' as const, cameraIds: ['camera-a'], from: 0, to };
    const start = Date.now();
    const first = await service.listIncidents(query, tenantId);
    const next = await service.listIncidents({ ...query, cursor: first.meta.nextCursor! }, tenantId);
    const facets = await service.incidentFacets(query, tenantId);
    expect(first.meta.total).toBe(volumeRows);
    expect(facets.total).toBe(volumeRows);
    expect(facets.detectionCount).toBe(volumeRows * 2);
    expect(facets.dimensions.type).toHaveLength(500);
    expect(new Set([...first.data, ...next.data].map(row => row.incidentId)).size).toBe(100);
    const plan: unknown = await incidents.collection.find({ tenantId, cameraId: { $in: ['camera-a'] }, lastSeenAt: { $gte: 0, $lt: to } })
      .sort({ lastSeenAt: -1, _id: -1 }).limit(51).explain('executionStats');
    if (!plan || typeof plan !== 'object' || !('executionStats' in plan)) throw new Error('Mongo explain executionStats missing');
    const stats = plan.executionStats;
    if (!stats || typeof stats !== 'object'
      || !('totalDocsExamined' in stats) || typeof stats.totalDocsExamined !== 'number'
      || !('totalKeysExamined' in stats) || typeof stats.totalKeysExamined !== 'number') {
      throw new Error('Mongo explain examined-document/key counters missing');
    }
    expect(stats.totalDocsExamined).toBeLessThanOrEqual(100);
    console.info(JSON.stringify({ assertion: 'alerts-workspace-volume', rows: volumeRows, elapsedMs: Date.now() - start,
      totalDocsExamined: stats.totalDocsExamined, totalKeysExamined: stats.totalKeysExamined }));
  } finally {
    await incidents.deleteMany({ tenantId });
    await connection.close();
  }
}, 240_000);
