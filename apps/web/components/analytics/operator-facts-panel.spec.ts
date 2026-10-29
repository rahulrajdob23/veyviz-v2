import { renderToStaticMarkup } from 'react-dom/server';
import { OperatorFactsPanel } from './operator-facts-panel';
import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: { value?: string }) =>
    ({
      title: 'Verified people counts',
      description: 'Direct area readings',
      selectSite: 'Select a site',
      unavailable: 'Unavailable',
      safeFallback: 'No confirmed reading is available.',
      peopleHereNow: 'People here now',
      lastReading: 'Last reading',
      lastRecorded: `Last recorded ${values?.value ?? ''}`,
      updatesDelayed: 'Updates temporarily delayed. Last recorded readings are shown.',
      directAreaCount: 'Direct area count',
      zeroAndUnavailable: 'Zero is a real reading.',
      observedAt: 'Observed',
      empty: 'No configured areas',
      reportingTimeUnavailable: 'Reporting time unavailable',
    })[key] ?? key,
}));

function area(id: string, label: string, value: number | null): OperatorFact {
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: 'demo',
    metric: 'area_people_count',
    unit: 'people',
    calculation: 'direct_reading',
    scope: { kind: 'named_area', id, label },
    status: value === null ? 'unavailable' : 'available',
    value,
    observedAt: value === null ? null : '2026-09-25T00:00:00.000Z',
    businessDate: null,
    timezone: null,
    timePolicyVersion: null,
    quality: value === null ? { state: 'unknown', reason: 'not_configured' } : { state: 'good' },
    source:
      value === null
        ? null
        : {
            perimeterOrBoundaryIds: ['mock-demo-lobby-area'],
            methodVersion: 'mock-v1',
            exactness: 'direct_observation',
          },
    ...(value === null ? { reason: 'not_configured' } : {}),
  };
}

function demoLobby(): OperatorSiteFacts {
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: 'demo',
    siteId: 'demo-lobby',
    siteLabel: 'Demo Lobby',
    reportingTime: {
      status: 'unavailable',
      ianaTimezone: null,
      businessDayStartsAt: null,
      window: null,
      reason: 'not_configured',
    },
    areas: [
      area('mock-count-area', 'Mock Count Area', 0),
      area('unconfigured-area', 'Unconfigured Area', null),
    ],
    boundaries: [],
  };
}

describe('OperatorFactsPanel', () => {
  it('shows only authoritative direct-area readings and distinguishes zero from unavailable', () => {
    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'demo-lobby', facts: demoLobby(), loading: false, error: null }),
    );

    expect(html).toContain('Demo Lobby');
    expect(html).toContain('Mock Count Area');
    expect(html).toContain('data-testid="area-fact-mock-count-area-value" data-status="available"');
    expect(html).toContain('>0<');
    expect(html).toContain('data-testid="area-fact-unconfigured-area-value" data-status="unavailable"');
    expect(html).toContain('>Unavailable<');
    expect(html).not.toContain('href=');
    expect(html).not.toContain('setup-link');
  });

  it('keeps missing site data unavailable instead of rendering a zero', () => {
    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'demo-lobby', facts: null, loading: false, error: 'unavailable' }),
    );

    expect(html).toContain('data-testid="operator-facts-unavailable"');
    expect(html).toContain('No confirmed reading is available.');
    expect(html).not.toContain('>0<');
  });

  it.each([false, true])('retains earlier readings during a temporary refresh failure or loading=%s', (loading) => {
    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'demo-lobby', facts: demoLobby(), loading,
        error: loading ? null : 'MongoServerSelectionError: private diagnostic' }),
    );
    expect(html).toContain('Updates temporarily delayed');
    expect(html).toContain('Last recorded');
    expect(html).toContain('Last reading');
    expect(html).not.toContain('People here now');
    expect(html).toContain('data-testid="area-fact-mock-count-area-value" data-status="stale"');
    expect(html).toContain('>0<');
    expect(html).not.toContain('MongoServerSelectionError');
    expect(html).not.toContain('data-testid="operator-facts-loading"');
    expect(html).not.toContain('data-testid="operator-facts-unavailable"');
  });
});
