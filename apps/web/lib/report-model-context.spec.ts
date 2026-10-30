import { reportModelBatchData, validReportModelContext, type ReportModelContext } from './report-model-context';

const facts = { A: 'Verified incident', B: 'Camera tampered for 20 minutes' };
export const modelContextFixture: ReportModelContext = {
  schemaVersion: 'report.model-context.v1',
  scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 1000, to: 2000 },
  timezone: 'Asia/Kolkata', generatedAt: '2026-10-30T00:00:00Z',
  facts: {
    A: { sourceId: 'alerts', unit: 'count', timeBasis: 'report_window', status: 'available' },
    B: { sourceId: 'camera-history', unit: 'minutes', timeBasis: 'report_window', status: 'partial', cameraId: 'camera-a' },
  },
  coverage: [{ id: 'alerts', status: 'available', capturedAt: '2026-10-30T00:00:00Z', timeBasis: 'report_window' }],
};

it('binds every catalogue fact to provenance and rejects missing or excess metadata', () => {
  expect(validReportModelContext(modelContextFixture, facts)).toBe(true);
  expect(validReportModelContext({ ...modelContextFixture, facts: { A: modelContextFixture.facts.A } }, facts)).toBe(false);
  expect(validReportModelContext({ ...modelContextFixture, facts: { ...modelContextFixture.facts, C: modelContextFixture.facts.A } }, facts)).toBe(false);
});

it('rejects accidental credential/tool fields before the worker receives context', () => {
  expect(validReportModelContext({ ...modelContextFixture, accessToken: 'secret' }, facts)).toBe(false);
  expect(validReportModelContext({ ...modelContextFixture, scope: { ...modelContextFixture.scope, apiUrl: '/private' } }, facts)).toBe(false);
  expect(validReportModelContext({ ...modelContextFixture, facts: { ...modelContextFixture.facts,
    A: { ...modelContextFixture.facts.A, tool: 'fetch' } } }, facts)).toBe(false);
});

it('includes only the current batch facts while preserving the shared reporting scope and limitations', () => {
  const batch = reportModelBatchData({ B: facts.B }, modelContextFixture);
  expect(batch).toEqual({ scope: modelContextFixture.scope, timezone: modelContextFixture.timezone,
    generatedAt: modelContextFixture.generatedAt, coverage: modelContextFixture.coverage,
    facts: { B: { sentence: facts.B, ...modelContextFixture.facts.B } } });
});
