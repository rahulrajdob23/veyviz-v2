import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { ALERT_SEARCH_TYPE_CODES, MobileV1AlertQueryHttpSchema } from '@veyviz/contracts';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import { AlertIncidentEntity, AlertIncidentSchema } from './models/alert-incident.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? it : it.skip)('searches persisted raw and grouped classifications beyond page one while preserving prose OR, exact totals, facets and scope', async () => {
  const connection = await createConnection(uri!, { dbName: 'veyviz_alerts_search_test' }).asPromise();
  const tenantId = `search-${randomUUID()}`;
  const foreignTenant = `${tenantId}-foreign`;
  const allTypesTenant = `${tenantId}-types`;
  const alerts = connection.model(AlertEntity.name, AlertSchema);
  const incidents = connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
  const service = Object.assign(Object.create(AppService.prototype), { alertModel: alerts, incidentModel: incidents }) as AppService;
  const search = 'تم رصد تسلل';
  const decoded = MobileV1AlertQueryHttpSchema.parse({ search, searchTypeAliases: 'intrusion_detected,intrusion_detected' });
  const row = (id: string, overrides: Record<string, unknown> = {}) => ({
    id, tenantId, incidentId: id, dedupeKey: `${tenantId}-${id}`, cameraId: 'camera-a', siteId: 'site-a', zoneId: 'zone-a',
    ts: 1000, type: 'intrusion_detected', severity: 'high', category: 'security', status: 'new', payload: { summary: 'Original owner prose' }, ...overrides,
  });
  const toIncident = (event: ReturnType<typeof row>) => ({
    id: event.id, tenantId: event.tenantId, activeMatchKey: `${event.tenantId}-${event.id}`, cameraId: event.cameraId,
    siteId: event.siteId, zoneId: event.zoneId, type: event.type, severity: event.severity, severityRank: 3, category: event.category,
    status: event.status === 'closed' ? 'closed' : 'active', lifecycle: 'rule_episode', ruleId: 'owner-rule',
    firstSeenAt: event.ts, lastSeenAt: event.ts, detectionCount: 1, summary: (event.payload as { summary?: string }).summary,
    listProjection: { latestEvent: { ...event, payload: event.payload } }, sourceEventIds: [event.id],
  });
  try {
    const rows = [
      ...Array.from({ length: 51 }, (_, index) => row(`classified-${index}`, { ts: 1000 + index })),
      row('authored-match', { type: 'fight', ts: 1060, payload: { summary: `${search} — manager's original note` } }),
      row('wrong-camera', { cameraId: 'camera-denied' }), row('wrong-tenant', { tenantId: foreignTenant }),
      row('wrong-site', { siteId: 'site-b' }), row('wrong-zone', { zoneId: 'zone-b' }),
      row('outside-window', { ts: 5000 }), row('wrong-severity', { severity: 'low' }),
      row('wrong-category', { category: 'operational' }), row('closed', { status: 'closed' }),
      row('literal-query', { type: 'fight', payload: { summary: 'Literal [gate].* note' } }),
    ];
    await alerts.insertMany(rows);
    await incidents.insertMany(rows.map(toIncident));
    const common = { cameraIds: ['camera-a'], siteId: 'site-a', zoneId: 'zone-a', severity: 'high', category: 'security', from: 900, to: 2000, query: decoded.search, searchTypeAliases: decoded.searchTypeAliases };
    const first = await service.list({ ...common, status: 'new', page: 1, limit: 50 }, tenantId);
    const second = await service.list({ ...common, status: 'new', page: 2, limit: 50 }, tenantId);
    expect(first.meta.total).toBe(52);
    expect(first.data).toHaveLength(50);
    expect(second.meta.total).toBe(52);
    expect(second.data).toHaveLength(2);
    expect(new Set([...first.data, ...second.data].map(event => event.id)).size).toBe(52);
    expect(first.data.find(event => event.id === 'authored-match')?.payload).toEqual({ summary: `${search} — manager's original note` });
    const stats = await service.stats({ ...common, status: 'new', tenantId });
    expect(stats.total).toBe(52);
    expect(stats.byType).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'intrusion_detected', count: 51 }), expect.objectContaining({ type: 'fight', count: 1 })]));
    const groupedQuery = { ...common, status: 'active', page: 1, limit: 50, projection: 'summary', timeBasis: 'detection_event_time' } as const;
    const groupedFirst = await service.listIncidents(groupedQuery, tenantId);
    const groupedSecond = await service.listIncidents({ ...groupedQuery, page: 2 }, tenantId);
    expect(groupedFirst.meta.total).toBe(52);
    expect(groupedFirst.data).toHaveLength(50);
    expect(groupedSecond.meta.total).toBe(52);
    expect(groupedSecond.data).toHaveLength(2);
    expect(new Set([...groupedFirst.data, ...groupedSecond.data].map(event => event.id)).size).toBe(52);
    expect((await service.list({ ...common, cameraIds: [], page: 1, limit: 50 }, tenantId)).meta.total).toBe(0);
    expect((await service.listIncidents({ ...groupedQuery, cameraIds: [] }, tenantId)).meta.total).toBe(0);
    const literal = { ...common, query: '[gate].*', searchTypeAliases: undefined, page: 1, limit: 50 };
    expect((await service.list(literal, tenantId)).data.map(event => event.id)).toEqual(['literal-query']);
    expect((await service.listIncidents(literal, tenantId)).data.map(event => event.id)).toEqual(['literal-query']);
    for (const aliases of [['unknown'], Array(26).fill('intrusion'), []]) {
      await expect(service.list({ ...common, searchTypeAliases: aliases, page: 1, limit: 50 }, tenantId)).rejects.toThrow('Invalid classification search aliases');
    }
    await expect(service.stats({ ...common, query: ' ', tenantId })).rejects.toThrow('Invalid classification search aliases');

    const classified = ALERT_SEARCH_TYPE_CODES.map(type => row(type, { tenantId: allTypesTenant, type, payload: { summary: 'Owner description in its original language' } }));
    await alerts.insertMany(classified);
    await incidents.insertMany(classified.map(toIncident));
    for (const type of ALERT_SEARCH_TYPE_CODES) {
      const query = { ...common, query: 'تصنيف عربي', searchTypeAliases: [type], page: 1, limit: 50 };
      expect((await service.list(query, allTypesTenant)).data.map(event => event.type)).toEqual([type]);
      expect((await service.listIncidents(query, allTypesTenant)).data.map(event => event.type)).toEqual([type]);
      const codeQuery = { ...query, query: type, searchTypeAliases: undefined };
      expect((await service.list(codeQuery, allTypesTenant)).data.some(event => event.type === type)).toBe(true);
      expect((await service.listIncidents(codeQuery, allTypesTenant)).data).toEqual([]);
    }
  } finally {
    await Promise.all([alerts.deleteMany({ tenantId: { $in: [tenantId, foreignTenant, allTypesTenant] } }), incidents.deleteMany({ tenantId: { $in: [tenantId, foreignTenant, allTypesTenant] } })]);
    await connection.close();
  }
}, 120_000);
