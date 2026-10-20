import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'mongoose';
import { AlertSchema } from '../../../alerts/src/models/alert.model';
import { AlertsIncidentChangeSchema, AlertsIncidentChangeCursorSchema } from '../../../alerts/src/models/alerts-incident-change.model';
import { AlertsIncidentChangesService } from '../../../alerts/src/services/alerts-incident-changes.service';
import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { adaptDailyDetectionForecast, forecastHistoryWindow } from './report-forecast-owner-adapter';
import { renderDetectionForecast } from './report-forecast-renderer';
import { renderEnterpriseReportHtml } from './report-html.renderer';
import { stabilizeReportPdfData } from './report-pdf';
import { buildReportCharts } from './report-charts';
import { createReportI18n } from '../i18n/report-i18n';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const pins: Record<string, string> = {
  en: '0cc96cd648f4e7257e8dd0a20a6ff8231c3af34d2ebec49f1c2466fef372f8ac',
  ar: '758e10f925fc29a621f99cd79f97fd417d4a96a3cdaeef35f092e47c78725191',
};

(process.env.REPORTS_PROJECTION_MONGO_URI ? describe : describe.skip)('R17 approved temporary-owner short history acceptance', () => {
  it.each(['en', 'ar'])('certifies actual new %s history before reporting insufficient coverage', async locale => {
    assert.equal(process.platform, 'linux'); assert.match(process.env.BUILD_ID ?? '', /^[a-f0-9-]{36}$/);
    const uri = process.env.REPORTS_PROJECTION_MONGO_URI!;
    const address = new URL(uri);
    assert.match(address.hostname, /^(127\.0\.0\.1|localhost|mongo|reports-[a-z0-9-]*mongo[a-z0-9-]*)$/,
      'Only Root job-owned temporary Mongo is admitted; never a staging Mongo endpoint');
    assert.equal(address.username, ''); assert.equal(address.password, '');
    const root = process.env.REPORTS_HISTORY_INPUT_DIR ?? '/workspace/r16-inputs';
    const rowBytes = readFileSync(`${root}/${locale}.row.json`);
    assert.equal(sha(rowBytes), pins[locale], 'ACTUAL_FROZEN_ROW_BYTES_CHANGED');
    const captured = JSON.parse(rowBytes.toString('utf8'));
    assert(captured.snapshot?.template && captured.snapshot.summaryInput != null, 'GENUINE_FROZEN_INPUT_REQUIRED');
    const capturedData = captured.snapshot.template;
    assert.equal(capturedData.meta.locale, locale);
    const siteId = capturedData.meta.runContext.site;
    const cameraId = capturedData.siteFacts.scope.cameraIds[0];
    assert(typeof siteId === 'string' && typeof cameraId === 'string');
    const tenantId = `history-fixture-${process.env.BUILD_ID}-${locale}`;
    const dbName = `workflow_reports_history_${randomUUID().replaceAll('-', '')}`;
    const connection = await createConnection(uri, { dbName, maxPoolSize: 4, serverSelectionTimeoutMS: 10000 }).asPromise();
    let emptyDatabaseVerified = false;
    const output = process.env.REPORTS_HISTORY_OUTPUT_DIR ?? '/workspace/results/history';
    mkdirSync(output, { recursive: true, mode: 0o700 });
    try {
      const hello = await connection.db!.admin().command({ hello: 1 }); assert.equal(hello.setName, 'rs0');
      assert.equal((await connection.db!.listCollections().toArray()).length, 0, 'REFUSE_NONEMPTY_DATABASE');
      emptyDatabaseVerified = true;
      const alerts = connection.model('HistoryAcceptanceAlert', AlertSchema.clone());
      const changes = connection.model('HistoryAcceptanceChange', AlertsIncidentChangeSchema.clone());
      const cursors = connection.model('HistoryAcceptanceCursor', AlertsIncidentChangeCursorSchema.clone());
      await Promise.all([alerts.init(), changes.init(), cursors.init()]);
      assert(Object.values(connection.models).every(model => model.db === connection));
      const owner = new AlertsIncidentChangesService(changes as any, cursors as any, alerts as any);
      assert.equal(await cursors.countDocuments({ tenantId }), 0);
      assert.equal(await alerts.countDocuments({ tenantId }), 0);
      assert.equal(await changes.countDocuments({ tenantId }), 0);
      const before = Date.now(), session = await connection.startSession();
      try {
        await session.withTransaction(async () => {
          // The real owner establishes coverage before its first insert, in the same transaction.
          await owner.beginNewHistoryInSession(tenantId, session);
          const id = randomUUID(), occurredAt = Date.now();
          await owner.appendInSession({ tenantId, sourceEventId: id, operation: 'create', before: null,
            after: { sourceEventId: id, incidentId: id, occurredAt, cameraId, siteId, type: 'queue', severity: 'high' } }, session);
          await alerts.create([{ tenantId, id, dedupeKey: id, incidentId: id, ts: occurredAt,
            cameraId, siteId, type: 'queue', severity: 'high' }], { session });
        });
      } finally { await session.endSession(); }
      const checkpoint: any = await cursors.findOne({ tenantId }).lean();
      assert(checkpoint.historyCheckpointId); assert.equal(checkpoint.historyValid, true);
      assert.equal(checkpoint.revision, 1); assert(new Date(checkpoint.historyVerifiedFrom).getTime() >= before);
      assert.equal(new Date(checkpoint.historyVerifiedFrom).getTime(), new Date(checkpoint.historyRetentionFloor).getTime());
      assert.equal(await alerts.countDocuments({ tenantId }), 1); assert.equal(await changes.countDocuments({ tenantId }), 1);
      const capturedAt = new Date().toISOString(), timezone = 'UTC';
      const scope = { tenantId, siteId, cameraIds: [cameraId], timezone, ...forecastHistoryWindow(capturedAt, timezone) };
      assert(new Date(checkpoint.historyVerifiedFrom).getTime() > scope.from);
      const projection = new ReportIncidentProjectionService({} as any, {} as any, {} as any, {} as any, {} as any);
      const daily = await projection.readHistoryFacts({ ...scope, expectedRevision: checkpoint.revision },
        { readDailyHistory: (request: any) => owner.readDailyHistory(request) } as any);
      assert.equal(daily.status, 'unavailable'); assert.equal(daily.reason, 'history_coverage_insufficient');
      const forecast = adaptDailyDetectionForecast({ ...scope, capturedAt: daily.capturedAt, history: daily });
      assert.equal(forecast.status, 'unavailable'); assert.equal(forecast.reason, 'history_coverage_insufficient');
      assert.deepEqual(forecast.forecast, []);
      const explanation = locale === 'ar' ? 'التوقع غير متاح' : 'Forecast unavailable';
      assert(renderDetectionForecast(forecast, locale).includes(explanation));
      const data = structuredClone(capturedData);
      data.forecast = forecast;
      data.meta.reportId = `RPT-history-${process.env.BUILD_ID}-${locale}`;
      Object.assign(data.meta.runContext, { reportRunId: data.meta.reportId, tenantId, site: siteId });
      for (const fixtureScope of [data.siteFacts?.scope, data.incidentFacts?.reportSnapshot?.scope])
        if (fixtureScope) Object.assign(fixtureScope, { tenantId, siteId, cameraIds: [cameraId] });
      const report = stabilizeReportPdfData(data), context = data.meta.runContext, i18n = createReportI18n(context);
      const html = renderEnterpriseReportHtml({ data: report, localeInput: context, charts: buildReportCharts(report, i18n) });
      assert(html.includes(explanation)); assert(!renderDetectionForecast(forecast, locale).includes('<table>'));
      const dataBytes = JSON.stringify(data);
      writeFileSync(`${output}/r17-${locale}.data.json`, dataBytes, { mode: 0o600 });
      writeFileSync(`${output}/r17-${locale}.html`, html, { mode: 0o600 });
      writeFileSync(`${output}/r17-${locale}.actual.json`, JSON.stringify({
        kind: 'actual-new-owner-checkpoint-short-history-forecast-renderer', locale, buildId: process.env.BUILD_ID,
        sourceRevision: process.env.EVENT_ACCEPTANCE_SOURCE_REVISION, dbName, tenantId, replicaSet: hello.setName,
        actualCapturedRowSha256: sha(rowBytes), checkpoint, firstTransaction: { alerts: 1, changes: 1, revision: 1 },
        daily, forecast, explanation, dataSha256: sha(dataBytes), htmlSha256: sha(html),
        allModelsInJobDatabase: true, fabricatedCheckpoint: false, clockMocked: false,
        rendererInputs: { data: `r17-${locale}.data.json`, html: `r17-${locale}.html` },
        nativePdfExecuted: false, pdfTextFactsCompared: false, familyAward: false,
        limitations: ['Approved isolated Cloud owner/forecast route; not old staging history certification',
          'Captured template is rebased fixture presentation; only forecast authority comes from the fresh real owner',
          'Root existing native-printer step must print and retain PDF after this test; prior backtests reused separately'],
      }, null, 2), { mode: 0o600 });
    } catch (error) {
      try {
        const owned = async (name: string) => connection.models[name]
          ? connection.models[name].find({ tenantId }).lean() : [];
        writeFileSync(`${output}/r17-${locale}.failure.json`, JSON.stringify({
          kind: 'retained-history-case-failure-before-temporary-cleanup', buildId: process.env.BUILD_ID, dbName, tenantId,
          errorClass: (error as Error).name, checkpoint: await owned('HistoryAcceptanceCursor'),
          alerts: await owned('HistoryAcceptanceAlert'), changes: await owned('HistoryAcceptanceChange'), familyAward: false,
        }, null, 2), { mode: 0o600 });
      } catch { /* Preserve the original assertion if failure retention itself is unavailable. */ }
      throw error;
    } finally {
      assert(dbName.startsWith('workflow_reports_history_'));
      if (emptyDatabaseVerified) await connection.dropDatabase();
      await connection.close();
    }
  }, 120000);
});
