import { AlertsTriageReportService } from './alerts-triage-report.service';
import { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';

const request = {
  tenantId: 'tenant-a', siteId: 'site-a', allowedCameraIds: ['camera-a'],
  from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z', limit: 2,
};
const occurredAt = Date.parse('2026-10-01T01:00:00Z');
const records = Array.from({ length: 3 }, (_, index) => ({
  occurredAt, transitionId: `transition-${3 - index}`,
  event: {
    tenantId: 'tenant-a', incidentId: `incident-${index}`, cameraId: 'camera-a', siteId: 'site-a',
    transitionId: `transition-${3 - index}`, triageVersion: 1, triageStatus: 'resolved',
    previousTriageStatus: 'new', occurredAt, actorId: 'operator-a',
  },
}));
const summary = { totalTransitions: 301, incidentCount: 201, acknowledgedTransitions: 100, resolvedTransitions: 201, latestOccurredAt: occurredAt };

function fixture() {
  const aggregate = { allowDiskUse: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([summary]) };
  const query = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(records) };
  const model = { aggregate: jest.fn().mockReturnValue(aggregate), find: jest.fn().mockReturnValue(query) };
  const service = new AlertsTriageReportService(model as never);
  return { service, model, aggregate, query };
}

describe('Alerts triage report data', () => {
  it('returns complete aggregate totals independent of the bounded detail page', async () => {
    const f = fixture();
    const result = await f.service.read(request);
    expect(result.summary.totalTransitions).toBe(301);
    expect(result.items).toHaveLength(2);
    expect(result.hasMore).toBe(true);
    expect(result.projectionFreshness).toBe('eventual');
    expect(f.query.limit).toHaveBeenCalledWith(3);
    expect(JSON.stringify(f.model.aggregate.mock.calls[0][0])).not.toContain('$limit');
    const match = f.model.aggregate.mock.calls[0][0][0].$match;
    expect(match).toEqual({ tenantId: 'tenant-a', cameraId: { $in: ['camera-a'] }, siteId: 'site-a', occurredAt: { $gte: Date.parse(request.from), $lte: Date.parse(request.to) } });
    expect(f.model.find).toHaveBeenCalledWith(match);
  });

  it('pages time ties by transition id and binds cursors to the effective scope', async () => {
    const f = fixture();
    const first = await f.service.read(request);
    await f.service.read({ ...request, cursor: first.nextCursor! });
    expect(f.model.find.mock.calls[1][0]).toMatchObject({ $and: [expect.any(Object), { $or: [
      { occurredAt: { $lt: occurredAt } },
      { occurredAt, transitionId: { $lt: 'transition-2' } },
    ] }] });
    await expect(f.service.read({ ...request, allowedCameraIds: ['camera-b'], cursor: first.nextCursor! })).rejects.toThrow('INVALID_ALERT_TRIAGE_REPORT_CURSOR');
    await expect(f.service.read({ ...request, tenantId: 'tenant-b', cursor: first.nextCursor! })).rejects.toThrow('INVALID_ALERT_TRIAGE_REPORT_CURSOR');
  });

  it('reports honest zero totals and no cursor for an empty scoped window', async () => {
    const f = fixture();
    f.aggregate.exec.mockResolvedValue([]);
    f.query.exec.mockResolvedValue([]);
    expect(await f.service.read({ ...request, allowedCameraIds: [] })).toMatchObject({
      items: [], hasMore: false, nextCursor: null,
      summary: { totalTransitions: 0, incidentCount: 0, latestOccurredAt: null },
    });
    expect(f.model.find.mock.calls[0][0].cameraId).toEqual({ $in: [] });
  });

  it.each([
    { allowedCameraIds: undefined }, { areaId: 'operational-area' }, { areaIds: ['operational-area'] },
    { from: undefined }, { to: 'not-a-time' }, { from: request.to, to: request.from },
    { limit: 201 }, { cursor: 'malformed' },
  ])('rejects missing, unsupported or malformed scope before querying %p', async change => {
    const f = fixture();
    await expect(f.service.read({ ...request, ...change })).rejects.toBeDefined();
    expect(f.model.find).not.toHaveBeenCalled();
    expect(f.model.aggregate).not.toHaveBeenCalled();
  });
});

describe('Existing Ledger report integration', () => {
  function domainFixture() {
    const reportData = {
      section: 'alerts_triage', summary, window: { from: 1, to: 2 }, generatedAt: 3,
      projectionFreshness: 'eventual', items: records.map(row => row.event), hasMore: true, nextCursor: 'cursor',
    };
    const fields = {
      getSettingsOrThrow: jest.fn().mockResolvedValue({ enabled: true }),
      listEvents: jest.fn().mockResolvedValue([{ status: 'resolved', evidenceHealth: { status: 'weak' }, financialBasisStatus: 'not_configured' }]),
      alertsTriageReports: { read: jest.fn().mockResolvedValue(reportData) },
      reportModel: { create: jest.fn(async value => value) },
      auditModel: { create: jest.fn().mockResolvedValue({}) },
    };
    const domain = Object.assign(Object.create(OperationsLedgerDomainService.prototype), fields) as OperationsLedgerDomainService;
    return { domain, fields, reportData };
  }

  it('preserves the legacy array when no triage section is requested', async () => {
    const f = domainFixture();
    expect(await f.domain.getReportData(request)).toEqual(await f.fields.listEvents());
    expect(f.fields.alertsTriageReports.read).not.toHaveBeenCalled();
    expect(f.fields.getSettingsOrThrow).toHaveBeenCalledWith('tenant-a', 'site-a');
  });

  it('reuses settings gates and selects the additive triage reader explicitly', async () => {
    const f = domainFixture();
    expect(await f.domain.getReportData({ ...request, section: 'alerts_triage' })).toEqual(f.reportData);
    expect(f.fields.listEvents).not.toHaveBeenCalled();
    f.fields.getSettingsOrThrow.mockRejectedValue(new Error('disabled'));
    f.fields.alertsTriageReports.read.mockClear();
    await expect(f.domain.getReportData({ ...request, section: 'alerts_triage' })).rejects.toThrow('disabled');
    expect(f.fields.alertsTriageReports.read).not.toHaveBeenCalled();
  });

  it('adds complete triage preview totals without replacing legacy report fields or persisting a partial detail page', async () => {
    const f = domainFixture();
    const result = await f.domain.createReport({
      tenantId: 'tenant-a', allowedCameraIds: ['camera-a'], actorId: 'operator-a', actorRole: 'admin',
      body: { siteId: 'site-a', from: request.from, to: request.to, sections: ['exceptions', 'alerts_triage'] },
    });
    expect(result.preview).toMatchObject({ totalExceptions: 1, resolvedExceptions: 1, weakEvidence: 1, billingPending: 1, alertsTriage: { ...summary, projectionFreshness: 'eventual' } });
    expect(result.preview.alertsTriage).not.toHaveProperty('items');
    expect(result.scopedCameraIds).toEqual(['camera-a']);
    expect(f.fields.alertsTriageReports.read).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', siteId: 'site-a', from: request.from, to: request.to, allowedCameraIds: ['camera-a'] }));
  });
});
