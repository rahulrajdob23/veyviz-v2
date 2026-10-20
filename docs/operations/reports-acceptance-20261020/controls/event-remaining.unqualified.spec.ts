// Cloud-only real Mongo business fixtures. Only job-owned temporary tenant data is read or corrected.
import mongoose from 'mongoose';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defer, throwError } from 'rxjs';
import { ReportsService } from './reports.service';
import { ReportSnapshotsService } from './report-snapshots.service';
import { ReportSummaryLlmService } from './report-summary-llm.service';
import { ReportIncidentProjectionService } from './report-incident-projection.service';
import * as projectionModels from '../models/incident-projection.model';
import { ReportRunSchema } from '../models/report-run.model';
import { OccupancyEventSchema } from '../models/occupancy-event.model';
import { LiveStateSchema } from '../models/livestate.model';
import { RecordingSchema } from '../models/recording.model';
import { AgentSchema } from '../models/agent.model';
import { CameraSchema } from '../models/camera.model';
import { PerimeterSchema } from '../models/perimeter.model';
import { PerimeterEventSchema } from '../models/perimeter-event.model';
import { ScheduledReportTickSchema } from '../models/scheduled-report-tick.model';
import { AlertSchema } from '../../../alerts/src/models/alert.model';
import { AlertTypeSchema } from '../../../alerts/src/models/alert-type.model';
import { AlertsIncidentJournalSchema, AlertsIncidentJournalCursorSchema } from '../../../alerts/src/models/alerts-incident-journal.model';
import { AlertsIncidentChangeSchema, AlertsIncidentChangeCursorSchema } from '../../../alerts/src/models/alerts-incident-change.model';
import { AlertsIncidentJournalService } from '../../../alerts/src/services/alerts-incident-journal.service';
import { AlertsIncidentChangesService, alertIncidentDetectionFacts } from '../../../alerts/src/services/alerts-incident-changes.service';
import { AlertTaxonomyMaintenanceService } from '../../../alerts/src/services/alert-taxonomy-maintenance.service';
import { AlertTypesService } from '../../../alerts/src/services/alert-types.service';
import { AppService as AlertsAppService } from '../../../alerts/src/app.service';
import { AlertsDomainService } from '../../../alerts/src/domains/alerts/alerts.service';

const FROM = Date.parse('2026-03-01T00:00:00.000Z');
const TO = Date.parse('2026-03-04T00:00:00.000Z');
const output = process.env.REPORT_EVENT_ACCEPTANCE_OUTPUT ?? '/workspace/results';
const hash = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const categories = (rows: Array<{ category: string; count: number }>) =>
  Object.fromEntries(rows.map(row => [row.category, row.count]));

async function fixture() {
  if (!process.env.REPORTS_PROJECTION_MONGO_URI || !process.env.BUILD_ID)
    throw new Error('Cloud BUILD_ID and temporary-Mongo URI are required; this test must not run on the laptop.');
  const dbName = `workflow_reports_event_${randomUUID().replaceAll('-', '')}`;
  const tenantId = `event-fixture-${randomUUID()}`;
  const connection = await mongoose.createConnection(process.env.REPORTS_PROJECTION_MONGO_URI,
    { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
  const model = (name: string, schema: mongoose.Schema) => connection.model(name, schema.clone());
  const alerts = model('EventAcceptanceAlert', AlertSchema);
  const types = model('EventAcceptanceAlertType', AlertTypeSchema);
  const v1Events = model('EventAcceptanceV1', AlertsIncidentJournalSchema);
  const v1Cursor = model('EventAcceptanceV1Cursor', AlertsIncidentJournalCursorSchema);
  const v2Events = model('EventAcceptanceV2', AlertsIncidentChangeSchema);
  const v2Cursor = model('EventAcceptanceV2Cursor', AlertsIncidentChangeCursorSchema);
  const projectionModel = (entity: keyof typeof projectionModels, schema: keyof typeof projectionModels) =>
    model((projectionModels[entity] as { name: string }).name, projectionModels[schema] as mongoose.Schema);
  const cursor = projectionModel('ReportIncidentProjectionCursorEntity', 'ReportIncidentProjectionCursorSchema');
  const detections = projectionModel('ReportIncidentDetectionEntity', 'ReportIncidentDetectionSchema');
  const mutations = projectionModel('ReportIncidentMutationEntity', 'ReportIncidentMutationSchema');
  const buckets = projectionModel('ReportIncidentTimeBucketEntity', 'ReportIncidentTimeBucketSchema');
  const bucketCursors = projectionModel('ReportIncidentTimeBucketCursorEntity', 'ReportIncidentTimeBucketCursorSchema');
  const occupancy = model('EventAcceptanceOccupancy', OccupancyEventSchema);
  const live = model('EventAcceptanceLive', LiveStateSchema);
  const recordings = model('EventAcceptanceRecording', RecordingSchema);
  const agents = model('EventAcceptanceAgent', AgentSchema);
  const cameras = model('EventAcceptanceCamera', CameraSchema);
  const perimeters = model('EventAcceptancePerimeter', PerimeterSchema);
  const perimeterEvents = model('EventAcceptancePerimeterEvent', PerimeterEventSchema);
  const ticks = model('EventAcceptanceTick', ScheduledReportTickSchema);
  const runs = model('EventAcceptanceRun', ReportRunSchema);
  const sites = model('EventAcceptanceSite', new mongoose.Schema({ tenantId: String, id: String, name: String, status: String }, { collection: 'sites' }));
  const zones = model('EventAcceptanceZone', new mongoose.Schema({ tenantId: String, id: String, floorId: String, name: String }, { collection: 'zones' }));
  await Promise.all(Object.values(connection.models).map(value => value.init()));
  const daily = connection.db!.collection('alerts_daily');
  await connection.db!.createCollection('alerts_daily');
  expect(connection.db!.databaseName).toBe(dbName);
  expect(Object.values(connection.models).every(value => value.db === connection)).toBe(true);
  const legacy = new AlertsIncidentJournalService(v1Events as any, v1Cursor as any);
  const changes = new AlertsIncidentChangesService(v2Events as any, v2Cursor as any, alerts as any);
  const projection = new ReportIncidentProjectionService(cursor as any, detections as any, mutations as any, buckets as any, bucketCursors as any);
  await changes.onModuleInit();
  await projection.onModuleInit();
  const alertTypes = new AlertTypesService(types as any);
  const maintenance = new AlertTaxonomyMaintenanceService(types as any, alerts as any, alertTypes, changes);
  const alertsApp = new AlertsAppService(alerts as any, cameras as any, zones as any, agents as any,
    alertTypes, {} as any, {} as any, {} as any, undefined, undefined, legacy, changes);
  const domain = new AlertsDomainService(alertsApp, alertTypes, maintenance, undefined as any, undefined as any,
    undefined, undefined, alerts as any, types as any, changes);
  const snapshots = new ReportSnapshotsService(runs as any);
  const reports = new ReportsService(occupancy as any, alerts as any, live as any, recordings as any,
    agents as any, cameras as any, perimeters as any, perimeterEvents as any, ticks as any,
    {} as any, {} as any, new ReportSummaryLlmService(), snapshots, undefined, undefined, undefined, projection);
  const requests: string[] = [];
  // Only the network boundary is replaced: every incident command below executes its real owner implementation.
  const transport = { close() {}, send: (pattern: { cmd: string }, payload: any) => defer(async () => {
    requests.push(pattern.cmd);
    switch (pattern.cmd) {
      case 'alerts.incidents.journal.page.v1': return domain.incidentJournalPage(payload);
      case 'alerts.incidents.changes.page.v2': return domain.incidentChangePage(payload);
      case 'alerts.incidents.changes.snapshot.v2': return domain.incidentChangeSnapshot(payload);
      case 'alerts.incidents.changes.snapshot.page.v2': return domain.incidentChangeSnapshotPage(payload);
      case 'alerts.incidents.history.daily.v1': return domain.incidentDailyHistory(payload);
      default: throw new Error(`Unexpected fixture owner command: ${pattern.cmd}`);
    }
  }) };
  (reports as any).alertsFactsClient = transport;
  (reports as any).analyticsFactsClient = { close() {}, send: () => throwError(() => new Error('Unrelated Analytics owner unavailable in this isolated event fixture')) };
  // The fixture's topology inventories are actual rows in the same DB; unrelated domain owners remain unavailable.
  (reports as any).readSiteOwner = async (owner: string, command: string, payload: any) => {
    if (owner === 'topology' && command === 'sites.list') return { data: await sites.find({ tenantId }).lean() };
    if (owner === 'topology' && command === 'cameras.list') return { data: await cameras.find({ tenantId }).lean(), meta: { page: payload.query.page, limit: payload.query.limit } };
    if (owner === 'topology' && command === 'agents.list') return { data: await agents.find({ tenantId, siteId: 'site-a' }).lean(), meta: { page: payload.query.page, limit: payload.query.limit } };
    if (owner === 'topology' && command === 'zones.list') return zones.find({ tenantId }).lean();
    if (owner === 'alerts' && command === 'alert-types.list') return types.find({ tenantId }).lean();
    throw new Error(`Unrelated fixture owner unavailable: ${owner}/${command}`);
  };
  await sites.create({ tenantId, id: 'site-a', name: 'Owned event fixture', status: 'active' });
  await agents.create({ tenantId, id: 'floor-a', siteId: 'site-a', name: 'Fixture floor', lastSeen: TO });
  for (const id of ['camera-a', 'camera-b']) await cameras.create({ tenantId, id, cameraId: id, agentId: 'floor-a',
    siteId: 'site-a', name: `Fixture ${id}`, rtspUrl: 'rtsp://fixture.invalid/unused' });
  await types.create([{ tenantId, id: 'type-change', key: 'event_fixture_change', label: 'Fixture classification change', category: 'operational' },
    { tenantId, id: 'type-keep', key: 'event_fixture_keep', label: 'Fixture unchanged class', category: 'operational' }]);
  const sourceRows = [
    { tenantId, id: 'source-a', dedupeKey: 'dedupe-a', incidentId: 'incident-a', cameraId: 'camera-a', siteId: 'site-a', floorId: 'floor-a',
      ts: FROM + 3600000, type: 'event_fixture_change', category: 'operational' as const, severity: 'medium' },
    { tenantId, id: 'source-b', dedupeKey: 'dedupe-b', incidentId: 'incident-b', cameraId: 'camera-b', siteId: 'site-a', floorId: 'floor-a',
      ts: FROM + 86400000 + 3600000, type: 'event_fixture_keep', category: 'operational' as const, severity: 'medium' },
  ];
  // Controlled fixture writer, not a public-ingest claim: source uniqueness and both actual journals share one transaction.
  const insert = async (row: typeof sourceRows[number]) => {
    const session = await connection.startSession();
    let created = false;
    try { await session.withTransaction(async () => {
      await changes.beginNewHistoryInSession(tenantId, session);
      const result = await alerts.updateOne({ tenantId, dedupeKey: row.dedupeKey }, { $setOnInsert: row }, { upsert: true, session });
      const facts = alertIncidentDetectionFacts(row, row.id, row.incidentId);
      const entry = await legacy.appendInSession({ tenantId, ...facts }, session);
      created = result.upsertedCount === 1;
      expect(entry.created).toBe(created);
      if (created) {
        await alerts.updateOne({ tenantId, id: row.id }, { $set: { incidentJournalRevision: entry.event.revision } }, { session });
        await changes.appendInSession({ tenantId, sourceEventId: row.id, operation: 'create', before: null, after: facts }, session);
      }
    }); } finally { await session.endSession(); }
    return created;
  };
  const build = (id: string) => reports.buildTemplateData(TO - FROM, 'site-a', tenantId, { locale: 'en', timezone: 'UTC' },
    { tenantId, site: 'site-a', timezone: 'UTC', locale: 'en', reportRunId: id,
      from: new Date(FROM).toISOString(), to: new Date(TO).toISOString(), generatedAt: new Date(TO).toISOString() });
  const whole = async () => {
    const names = (await connection.db!.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name).sort();
    const collections: Record<string, unknown[]> = {};
    for (const name of names) collections[name] = await connection.db!.collection(name).find({}).sort({ _id: 1 }).toArray();
    return plain({ databaseName: dbName, tenantId, allModelsInSameDatabase: Object.values(connection.models).every(value => value.db === connection), collections });
  };
  const correct = async () => {
    await types.updateOne({ tenantId, key: 'event_fixture_change' }, { $set: { category: 'suspicious' } });
    return maintenance.backfillTenant(tenantId, { dryRun: false });
  };
  const close = async () => { await reports.onModuleDestroy(); (alertsApp as any).topologyClient.close(); await connection.close(); };
  return { connection, dbName, tenantId, alerts, types, daily, v1Events, v1Cursor, v2Events, v2Cursor, mutations,
    runs, projection, changes, snapshots, reports, requests, sourceRows, insert, build, whole, correct, maintenance, close };
  } catch (error) { await connection.close(); throw error; }
}

(process.env.REPORT_EVENT_ACCEPTANCE === '1' ? describe : describe.skip)('R10/R11 isolated real-owner Mongo business acceptance', () => {
  const previousEnv = { ...process.env };
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'owned-cloud-event-fixture-only';
    process.env.REPORT_SUMMARY_LLM_ENABLED = 'false';
    for (const key of ['REDIS_URL', 'REDIS_URL_FILE', 'WATCHLIST_REDIS_URL', 'WATCHLIST_REDIS_URL_FILE']) delete process.env[key];
    mkdirSync(output, { recursive: true });
  });
  afterEach(() => { process.env = { ...previousEnv }; });

  it('R10 public taxonomy correction moves the source/journal/daily/Reports classification once and preserves the frozen original', async () => {
    const f = await fixture();
    try {
      expect(await f.insert(f.sourceRows[0])).toBe(true);
      expect(await f.insert(f.sourceRows[1])).toBe(true);
      expect(await f.insert(f.sourceRows[0])).toBe(false);
      const initialBackfill = await f.maintenance.backfillTenant(f.tenantId, { dryRun: false });
      expect(initialBackfill.alertsUpdated).toBe(0);
      process.env.REPORTS_INCIDENT_SOURCE_MODE = 'owner';
      const original = await f.build('r10-original');
      expect(original.alerts.total).toBe(2);
      expect(original.alertTotals).toMatchObject({ operational: 2, suspicious: 0 });
      const rawFrozen = plain(await f.runs.findOne({ tenantId: f.tenantId, reportRunId: 'r10-original' }).lean());
      const html = f.reports.renderTemplateHtml(original);
      const before = await f.whole();
      const correction = await f.correct();
      expect(correction.alertsUpdated).toBe(1);
      expect(await f.alerts.countDocuments({ tenantId: f.tenantId })).toBe(2);
      expect(await f.v1Events.countDocuments({ tenantId: f.tenantId })).toBe(2);
      const journal = await f.v2Events.find({ tenantId: f.tenantId }).sort({ revision: 1 }).lean() as any[];
      expect(journal).toHaveLength(3);
      expect(journal[2]).toMatchObject({ sourceEventId: 'source-a', operation: 'correct', revision: 3,
        before: { category: 'operational' }, after: { category: 'suspicious' } });
      expect(await f.alerts.findOne({ tenantId: f.tenantId, id: 'source-a' }).lean()).toMatchObject({ category: 'suspicious' });
      const daily = await f.daily.find({ tenantId: f.tenantId }).sort({ day: 1, cameraId: 1 }).toArray();
      expect(daily.map(row => ({ cameraId: row.cameraId, day: row.day.toISOString(), total: row.total, byCategory: row.byCategory })))
        .toEqual([{ cameraId: 'camera-a', day: '2026-03-01T00:00:00.000Z', total: 1, byCategory: { suspicious: 1 } },
          { cameraId: 'camera-b', day: '2026-03-02T00:00:00.000Z', total: 1, byCategory: { operational: 1 } }]);
      const updated = await f.build('r10-after');
      expect(updated.alerts.total).toBe(2);
      expect(updated.alertTotals).toMatchObject({ operational: 1, suspicious: 1 });
      expect(updated.incidentFacts!.detectionTotal).toBe(2);
      expect(await f.mutations.countDocuments({ tenantId: f.tenantId })).toBe(1);
      const after = await f.whole();
      const repeat = await f.maintenance.backfillTenant(f.tenantId, { dryRun: false });
      expect(repeat.alertsUpdated).toBe(0);
      expect(await f.v2Events.countDocuments({ tenantId: f.tenantId })).toBe(3);
      const repeated = await f.build('r10-after');
      expect(repeated).toEqual(updated);
      expect(await f.mutations.countDocuments({ tenantId: f.tenantId })).toBe(1);
      expect(await f.build('r10-original')).toEqual(original);
      expect(f.reports.renderTemplateHtml(await f.build('r10-original'))).toBe(html);
      expect(plain(await f.runs.findOne({ tenantId: f.tenantId, reportRunId: 'r10-original' }).lean())).toEqual(rawFrozen);
      const final = await f.whole();
      writeFileSync(join(output, 'event-r10.actual.json'), JSON.stringify({ kind: 'real-Mongo-public-taxonomy-business-fixture',
        buildId: process.env.BUILD_ID, sourceRevision: process.env.EVENT_ACCEPTANCE_SOURCE_REVISION,
        dbName: f.dbName, scope: { tenantId: f.tenantId, site: 'site-a', cameraIds: ['camera-a', 'camera-b'], from: FROM, to: TO, timezone: 'UTC' },
        literalExpected: { sources: 2, v1Creates: 2, v2AfterCorrection: 3, correctionReceipts: 1,
          before: { operational: 2, suspicious: 0 }, after: { operational: 1, suspicious: 1 } },
        initialBackfill, correction, repeatedBackfill: repeat, before, after, final,
        frozenOriginalRowSHA256: hash(rawFrozen), frozenOriginalGraphSHA256: hash(original), frozenOriginalHTMLSHA256: hash(html),
        duplicateOnce: true, correctionMovesOnce: true, frozenOriginalUnchanged: true,
        fixtureWriterScope: 'Controlled insert/upsert plus actual v1/v2 journals in one transaction; no public live-ingest claim',
        corrections: 'Only public AlertTaxonomyMaintenanceService.backfillTenant; no private correction invocation', familyAward: false }));
    } finally { await f.close(); }
  }, 120000);

  it('R11 real legacy/shadow/owner reads select actual divergent classifications and rollback without rewriting frozen runs', async () => {
    const modeBefore = process.env.REPORTS_INCIDENT_SOURCE_MODE;
    const f = await fixture();
    try {
      await f.insert(f.sourceRows[0]); await f.insert(f.sourceRows[1]);
      await f.maintenance.backfillTenant(f.tenantId, { dryRun: false });
      process.env.REPORTS_INCIDENT_SOURCE_MODE = 'owner';
      await f.build('r11-owner-before'); // Publish the actual owner projection before correction.
      await f.correct();
      const table: any[] = [];
      let ownerFrozen: any;
      for (const mode of ['legacy', 'shadow', 'owner', 'legacy'] as const) {
        process.env.REPORTS_INCIDENT_SOURCE_MODE = mode;
        const requestStart = f.requests.length;
        const data = await f.build(`r11-${mode}-${table.length}`);
        const commands = f.requests.slice(requestStart);
        expect(data.alerts.total).toBe(2);
        expect(data.incidentFacts!.detectionTotal).toBe(2);
        expect(data.alertTotals).toMatchObject(mode === 'owner' ? { operational: 1, suspicious: 1 } : { operational: 2, suspicious: 0 });
        const audit = data.incidentFacts!.sourceAudit!;
        expect(audit).toMatchObject({ mode, selected: mode === 'owner' ? 'owner' : 'legacy' });
        if (mode === 'legacy') {
          expect(commands).toEqual(['alerts.incidents.journal.page.v1']);
          expect(audit.comparison.status).toBe('not_requested');
        } else if (mode === 'owner') {
          expect(commands).toContain('alerts.incidents.changes.page.v2');
          expect(commands).not.toContain('alerts.incidents.journal.page.v1');
          ownerFrozen = data;
        } else {
          expect(commands).toContain('alerts.incidents.journal.page.v1');
          expect(commands).toContain('alerts.incidents.changes.page.v2');
          expect(audit.comparison).toMatchObject({ status: 'not_comparable' });
          expect(audit.comparison.reasons).toContain('different_revision_basis');
        }
        table.push({ mode, reportId: data.meta.reportId, selected: audit.selected, incidents: data.alerts.total,
          detections: data.incidentFacts!.detectionTotal, byCategory: categories(data.incidentFacts!.byCategory), audit, actualCommands: commands });
      }
      const requestsBeforeFrozenRead = f.requests.length;
      expect(await f.build('r11-owner-2')).toEqual(ownerFrozen);
      expect(f.requests).toHaveLength(requestsBeforeFrozenRead);
      if (modeBefore === undefined) delete process.env.REPORTS_INCIDENT_SOURCE_MODE;
      else process.env.REPORTS_INCIDENT_SOURCE_MODE = modeBefore;
      expect(process.env.REPORTS_INCIDENT_SOURCE_MODE).toBe(modeBefore);
      writeFileSync(join(output, 'event-r11.actual.json'), JSON.stringify({ kind: 'real-owner-process-local-source-selection-and-rollback',
        buildId: process.env.BUILD_ID, sourceRevision: process.env.EVENT_ACCEPTANCE_SOURCE_REVISION,
        dbName: f.dbName, table, modeBefore: modeBefore ?? null, restoredMode: process.env.REPORTS_INCIDENT_SOURCE_MODE ?? null,
        restored: true, frozenOwnerRunUnchangedUnderLegacy: true, wholeDatabase: await f.whole(),
        interpretation: 'Actual v1 append history remains operational2; actual corrected v2 owner is operational1/suspicious1. Independent revision spaces are honestly not_comparable, never fabricated equal/divergent audit status.',
        limitations: ['Process-local configuration and in-process real owner transport; no staging global-mode or network rollout claim'], familyAward: false }));
    } finally {
      if (modeBefore === undefined) delete process.env.REPORTS_INCIDENT_SOURCE_MODE;
      else process.env.REPORTS_INCIDENT_SOURCE_MODE = modeBefore;
      await f.close();
    }
  }, 120000);
});
