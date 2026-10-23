import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { ReportRunEntity, ReportRunSchema } from '../models/report-run.model';
import { ReportSnapshotsService } from './report-snapshots.service';
import { ReportsDomainService } from '../domains/reports/reports.service';
import { createReportsServiceFixture, FIXED_NOW } from './__fixtures__/reports-service.fixture';

const mongoUri = process.env.REPORTS_INTEGRATION_MONGO_URI;

(mongoUri ? it : it.skip)('R02 real Mongo persists one concurrent snapshot and rejects changed scope after reconnect', async () => {
  const connection = await createConnection(mongoUri!, { dbName: 'veyviz_reports_r1_test' }).asPromise();
  const model = connection.model(ReportRunEntity.name, ReportRunSchema);
  const tenantId = `r1-${randomUUID()}`;
  const reportRunId = 'concurrent-run';
  const scope = JSON.stringify({ site: 'site-a', windowMs: 60_000, locale: 'en', timezone: 'UTC', mode: 'relative' });
  try {
    const service = new ReportSnapshotsService(model);
    const fixture = createReportsServiceFixture();
    (fixture.service as unknown as { reportSnapshots: ReportSnapshotsService }).reportSnapshots = service;
    const domain = new ReportsDomainService({} as never, fixture.service, {} as never);
    const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'r1-local-fixture-token';
    const clock = jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    try {
      const request = { tenantId: 'tenant-1', site: 'site-a', windowMs: 3_600_000,
        idempotencyKey: `r1-domain-${randomUUID()}`, internalToken: 'r1-local-fixture-token',
        timezone: 'UTC', locale: 'en' };
      const preview = await domain.templateData(request);
      clock.mockReturnValue(FIXED_NOW + 30_000);
      const replay = await domain.templateData(request);
      expect(replay.data).toEqual(preview.data);
      expect(replay.html).toBe(preview.html);
      expect(fixture.operatorFactsSend).toHaveBeenCalledTimes(1);
      await expect(domain.templateData({ ...request, site: 'site-b' }))
        .rejects.toThrow('different report scope');

      // Construct an old-format row only within this UUID-owned local test run.
      const runId = preview.data.meta.reportId;
      const oldScope = JSON.stringify({site:'site-a', windowMs:request.windowMs, locale:'en', timezone:'UTC',
        from:FIXED_NOW-request.windowMs, to:FIXED_NOW});
      await model.updateOne({tenantId:request.tenantId, reportRunId:runId},
        {$set:{scope:oldScope, summary:'Previously saved unchecked summary'}, $unset:{'snapshot.summaryValidation':1}});
      const oldBefore = await model.findOne({tenantId:request.tenantId, reportRunId:runId}).lean();
      const legacy = await domain.templateData(request);
      const summaryReply = await domain.summary(request);
      expect(legacy.data.meta).toEqual(preview.data.meta);
      expect(legacy.data.summary.text).toBe('Legacy summary (facts unchecked): Previously saved unchecked summary');
      expect(legacy.html).toContain('Legacy summary');
      expect(summaryReply.window).toEqual({from:Date.parse(preview.data.meta.runContext!.from!), to:Date.parse(preview.data.meta.runContext!.to!)});
      expect(fixture.operatorFactsSend).toHaveBeenCalledTimes(1);
      const relativeScope = JSON.stringify({site:'site-a', windowMs:request.windowMs, locale:'en', timezone:'UTC', mode:'relative'});
      const winners = await Promise.all([service.freeze(request.tenantId, runId, relativeScope, {replacement:1}),
        service.freeze(request.tenantId, runId, relativeScope, {replacement:2})]);
      expect(winners[0].snapshot).toEqual(oldBefore!.snapshot);
      expect(winners[1].summary).toBe(oldBefore!.summary);
      expect(await model.findOne({tenantId:request.tenantId, reportRunId:runId}).lean()).toEqual(oldBefore);
    } finally {
      clock.mockRestore();
      if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    }
    const rows = await Promise.all([
      service.freeze(tenantId, reportRunId, scope, { incidents: 2, from: 1_000_000, to: 1_060_000 }),
      service.freeze(tenantId, reportRunId, scope, { incidents: 9, from: 2_000_000, to: 2_060_000 }),
    ]);
    expect(rows[0].snapshot).toEqual(rows[1].snapshot);
    expect(await model.countDocuments({ tenantId, reportRunId })).toBe(1);
    const summaryChoices = await Promise.all([service.saveSummary(tenantId, reportRunId, 'Frozen summary'),
      service.saveSummary(tenantId, reportRunId, 'Another checked summary')]);
    expect(summaryChoices[0]?.summary).toBe(summaryChoices[1]?.summary);
    const summary = summaryChoices[0];
    await connection.close();
    const reopened = await createConnection(mongoUri!, { dbName: 'veyviz_reports_r1_test' }).asPromise();
    try {
      const restarted = new ReportSnapshotsService(reopened.model(ReportRunEntity.name, ReportRunSchema));
      const retry = await restarted.read(tenantId, reportRunId, scope);
      expect(retry?.snapshot).toEqual(rows[0].snapshot);
      expect(retry?.summary).toBe(summary?.summary);
      expect(await restarted.read(`${tenantId}-other`, reportRunId, scope)).toBeNull();
      await expect(restarted.read(tenantId, reportRunId, scope.replace('site-a', 'site-b')))
        .rejects.toThrow('different report scope');
    } finally { await reopened.close(); }
  } finally { await connection.close(); }
}, 30_000);
