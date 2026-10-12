import { buildReportEvidence } from './report-evidence';
import { createReportsServiceFixture, FIXED_NOW } from './__fixtures__/reports-service.fixture';
import type { ReportIncidentFacts } from './report-incident-facts';

const context = { tenantId: 'tenant-1', site: 'site-a',
  generatedAt: new Date(FIXED_NOW).toISOString() };

it.each(['available', 'unavailable'] as const)('uses site-neutral C-004 wording for an %s estimate', async status => {
  const { service } = createReportsServiceFixture();
  const data = await service.buildTemplateData(3_600_000, 'site-a', 'tenant-1', undefined,
    { ...context, from: new Date(FIXED_NOW - 3_600_000).toISOString(),
      to: context.generatedAt, timezone: 'UTC' });
  const estimate = data.operatorFacts!.boundaries[0].mallEstimate;
  estimate.status = status;
  estimate.value = status === 'available' ? 17 : null;
  const text = buildReportEvidence(data, context).claims.find(claim => claim.id === 'C-004')?.text;
  expect(text).toBe(status === 'available'
    ? 'The site people estimate was 17, calculated from the opening balance plus entries minus exits.'
    : 'The site people estimate was unavailable from the analytics owner.');
});

it.each(['complete zero', 'positive incomplete'] as const)('R14 validates incident evidence for %s', async (scenario) => {
  const fixture = createReportsServiceFixture(scenario === 'complete zero' ? { alertDocs: [] } : {});
  const data = await fixture.service.buildTemplateData(3_600_000, 'site-a', 'tenant-1', undefined,
    { tenantId: 'tenant-1', site: 'site-a', from: new Date(FIXED_NOW - 3_600_000).toISOString(),
      to: context.generatedAt, generatedAt: context.generatedAt, timezone: 'UTC' });
  const incidents = (data as unknown as { incidentFacts: ReportIncidentFacts }).incidentFacts;
  if (scenario === 'complete zero') {
    expect(incidents.completeness).toBe('complete');
    expect(data.alerts.total).toBe(0);
  } else {
    expect(data.alerts.total).toBeGreaterThan(0);
    incidents.completeness = 'partial';
  }
  expect(buildReportEvidence(data, context).claims.find(claim => claim.id === 'C-002')?.status)
    .toBe(scenario === 'complete zero' ? 'supported' : 'partial');
});

it('R14 names camera capture time and preserves partial unknown camera coverage', async () => {
  const fixture = createReportsServiceFixture();
  const data = await fixture.service.buildTemplateData(3_600_000, 'site-a', 'tenant-1');
  const health = data.siteFacts!.sources.systemHealth;
  health.status = 'partial';
  health.timeBasis = 'Current camera status snapshot captured at 2026-03-25T12:00:00.000Z; historical uptime is unavailable.';
  const claim = buildReportEvidence(data, context).claims.find(item => item.id === 'C-001');
  expect(claim?.status).toBe('partial');
  expect(claim?.text).toContain('2026-03-25T12:00:00.000Z');
  expect(claim?.text).not.toContain('at report end');
});

it.each([0, 4])('R14 does not assert offline counts when camera health is unavailable (%i legacy cameras)', async (count) => {
  const { service } = createReportsServiceFixture();
  const data = await service.buildTemplateData(3_600_000, 'site-a', 'tenant-1');
  data.siteFacts!.sources.systemHealth.status = 'unavailable';
  data.kpis.cameraTotal = count;
  data.kpis.cameraOffline = count;
  const claim = buildReportEvidence(data, context).claims.find(item => item.id === 'C-001');
  expect(claim).toMatchObject({ status: 'unavailable' });
  expect(claim?.text).toContain('no offline camera count is established');
  expect(claim?.text).not.toContain('configured cameras were confirmed offline');
});
