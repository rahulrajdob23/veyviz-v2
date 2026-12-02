import { buildReportPreviewCsv } from './report-preview-csv';

const meta = {
  reportId: 'saved-1', siteName: 'Shop "A", East', generatedAt: '2026-11-01T06:00:00Z',
  dateFrom: '2026-10-25T04:00:00Z', dateTo: '2026-11-01T05:00:00Z',
  classification: 'private', window: 'weekly', locale: 'en' as const, direction: 'ltr' as const,
};

it('exports owner-supplied metrics, original timestamps and explicit zero', () => {
  const csv = buildReportPreviewCsv({ meta, reportBusinessAnalysis: {
    schemaVersion: 'report.business.v1', purpose: 'Weekly operations', configurationAsOf: meta.generatedAt,
    syntheticTestData: true,
    sections: [{
      id: 'zone-1', title: ' +1+1', question: 'Questions', summary: 'No estimate', configured: 'configured',
      status: 'partial', metrics: [
        { label: 'Recorded entries', value: '0', unit: 'entries', timeBasis: 'Business week' },
        { label: '=1+1', value: 'Unavailable', timeBasis: 'Business week' },
      ],
      findings: [], coverage: { statement: 'Partial', cameraHealth: 'Unavailable', changes: [] },
    }, {
      id: 'zone-2', title: ' +1+1', question: 'Questions', summary: 'Measured', configured: 'configured',
      status: 'available', metrics: [{ label: 'Recorded entries', value: '4', unit: 'entries', timeBasis: 'Business week' }],
      findings: [], coverage: { statement: 'Complete', cameraHealth: 'Available', changes: [] },
    }],
    incidents: [], actions: [], limitations: [], continuity: { status: 'unavailable', statement: 'Unknown' },
  } });

  expect(csv).toContain('"saved-1","Shop ""A"", East","2026-10-25T04:00:00Z","2026-11-01T05:00:00Z"');
  expect(csv).toContain('"zone-1","\' +1+1","partial","Recorded entries","0","entries"');
  expect(csv).toContain('"zone-2","\' +1+1","available","Recorded entries","4","entries"');
  expect(csv).toContain('"\'=1+1","Unavailable","","Business week"');
});

it('does not create an empty download when there are no owner metrics', () => {
  expect(buildReportPreviewCsv({ meta })).toBeNull();
});
