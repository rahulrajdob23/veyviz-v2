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

it('accepts actual owner coverage nulls and preserves long LPR/watchlist provenance in model batches', () => {
  const ids = ['G-lprActors', 'G-lprPolicyHits', 'G-watchlistProfileChanges'];
  const catalogue = Object.fromEntries(ids.map(id => [id, 'Verified owner fact']));
  const provenance = 'Retained owner history is correlated to the selected report window; missing history is disclosed. '.repeat(3);
  const context: ReportModelContext = { ...modelContextFixture,
    facts: Object.fromEntries(ids.map(id => [id, { ...modelContextFixture.facts.A, timeBasis: provenance }])),
    coverage: [
      { id: 'incidents', status: 'unavailable', capturedAt: null, dataThrough: null, timeBasis: null },
      { id: 'lpr', status: 'partial', capturedAt: null, timeBasis: 'x'.repeat(8_000) },
    ],
  };
  expect(validReportModelContext(context, catalogue)).toBe(true);
  expect(reportModelBatchData(catalogue, context)).toEqual({ scope: context.scope, timezone: context.timezone,
    generatedAt: context.generatedAt, coverage: context.coverage,
    facts: Object.fromEntries(ids.map(id => [id, { sentence: catalogue[id], ...context.facts[id] }])) });
});

it.each([null, 123, {}, '', 'x'.repeat(8_001)])('rejects invalid fact provenance without dropping that fact: %p', timeBasis => {
  const context = { ...modelContextFixture, facts: { ...modelContextFixture.facts,
    A: { ...modelContextFixture.facts.A, timeBasis } } };
  expect(validReportModelContext(context, facts)).toBe(false);
});

it.each([
  { capturedAt: 123 }, { capturedAt: 'not-a-date' }, { timeBasis: 123 }, { timeBasis: {} },
  { timeBasis: '' }, { timeBasis: 'x'.repeat(8_001) }, { id: 'x'.repeat(129) },
])('keeps coverage date/type/identifier/provenance bounds: %p', change => {
  const context = { ...modelContextFixture, coverage: [{ ...modelContextFixture.coverage[0], ...change }] };
  expect(validReportModelContext(context, facts)).toBe(false);
});

it('allows the exact fact provenance bound while retaining unit, source and generated-date limits', () => {
  const context = { ...modelContextFixture, facts: { ...modelContextFixture.facts,
    A: { ...modelContextFixture.facts.A, timeBasis: 'x'.repeat(8_000) } } };
  expect(validReportModelContext(context, facts)).toBe(true);
  for (const change of [{ unit: 'x'.repeat(65) }, { sourceId: 'x'.repeat(129) }]) {
    expect(validReportModelContext({ ...context, facts: { ...context.facts, A: { ...context.facts.A, ...change } } }, facts)).toBe(false);
  }
  expect(validReportModelContext({ ...context, generatedAt: null }, facts)).toBe(false);
});
