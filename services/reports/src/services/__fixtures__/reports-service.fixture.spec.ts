import {
  createReportsServiceFixture,
  DEFAULT_REPORT_FIXTURE_DOCS,
  FIXED_FROM,
  FIXED_NOW,
} from './reports-service.fixture';

beforeEach(() => {
  const { REPORTS_INCIDENT_SOURCE_MODE: _mode, ...env } = process.env;
  jest.replaceProperty(process, 'env', env);
});
afterEach(() => jest.restoreAllMocks());

const context = {
  tenantId: 'tenant-1',
  site: 'site-a',
  timezone: 'UTC',
  locale: 'en',
  from: new Date(FIXED_FROM).toISOString(),
  to: new Date(FIXED_NOW).toISOString(),
  generatedAt: new Date(FIXED_NOW).toISOString(),
};

it('supports the default owner source with scoped grouped incidents and pinned identities', async () => {
  const original = DEFAULT_REPORT_FIXTURE_DOCS.alertDocs[0];
  const fixture = createReportsServiceFixture({
    alertDocs: [
      { ...original, id: 'event-a', incidentId: 'incident-a' },
      { ...original, id: 'event-b', incidentId: 'incident-a' },
      { ...DEFAULT_REPORT_FIXTURE_DOCS.alertDocs[1], id: 'other-site', incidentId: 'other-site' },
      { ...original, tenantId: 'tenant-2', id: 'other-tenant', incidentId: 'other-tenant' },
    ],
  });

  const data = await fixture.service.buildTemplateData(
    FIXED_NOW - FIXED_FROM,
    'site-a',
    'tenant-1',
    { locale: 'en' },
    context,
  );

  expect(fixture.incidentProjection.readFacts).toHaveBeenCalledTimes(1);
  expect(fixture.incidentFactsSend).not.toHaveBeenCalled();
  expect(data.alerts.total).toBe(1);
  expect(fixture.reportSnapshots.freeze.mock.calls[0][3].template.incidentFacts).toMatchObject({
    total: 1,
    detectionTotal: 2,
    sourceAudit: { mode: 'owner', selected: 'owner' },
    reportSnapshot: {
      source: 'alerts.incidents.changes.page.v2',
      identityEvidence: { sourceEventIds: ['event-a', 'event-b'], incidentIds: ['incident-a'] },
    },
  });
});

it('propagates an owner projection failure without switching to the legacy journal', async () => {
  const fixture = createReportsServiceFixture();
  fixture.incidentProjection.readFacts.mockRejectedValue(new Error('owner unavailable'));

  await expect(
    fixture.service.buildTemplateData(
      FIXED_NOW - FIXED_FROM,
      'site-a',
      'tenant-1',
      { locale: 'en' },
      context,
    ),
  ).rejects.toThrow('owner unavailable');
  expect(fixture.incidentFactsSend).not.toHaveBeenCalled();
});
