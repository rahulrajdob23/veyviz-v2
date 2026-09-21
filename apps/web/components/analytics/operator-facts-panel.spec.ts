import { renderToStaticMarkup } from 'react-dom/server';
import { OperatorFactsPanel } from './operator-facts-panel';
import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';

let mockLocale = 'en';
let mockAccess = {
  principalType: 'user' as const,
  principalIds: ['admin-a'],
  roles: ['admin'],
  permissions: ['topology.polygons.write'],
  scopedPermissions: [] as string[],
};

jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: (namespace: string) => (key: string, values?: Record<string, string>) => {
    const english: Record<string, string> = {
      eyebrow: 'People counts',
      title:
        namespace === 'inventory.site.peopleCounting'
          ? 'People counting setup'
          : 'What the cameras counted',
      description: 'Direct area counts and door movement are separate.',
      reportingDay: '{date} · {timezone} · day starts {start}',
      reportingTimeUnavailable: 'Reporting time unavailable',
      unavailable: 'Unavailable',
      safeFallback: 'Missing data is not shown as zero.',
      selectSite: 'Select a site',
      peopleHereNow: 'People here now',
      directAreaCount: 'Direct area count',
      zeroAndUnavailable: 'Zero is a real reading.',
      mallEstimate: 'Estimated people in this place',
      estimateMethod: 'Verified balance + entries - exits',
      latestMovement: 'Latest movement',
      reportingDayTotals: 'Reporting-day totals',
      entered: 'entered',
      exited: 'exited',
      empty: 'No configured areas',
      observedAt: 'Observed {value}',
      notReady: 'Setup incomplete',
      'errors.boundary_set_missing': 'Add at least one complete exterior boundary set.',
      'errors.coverage_unconfirmed':
        'Confirm complete exterior coverage and no overlapping boundaries.',
      'errors.opening_baseline_invalid':
        'Enter a whole opening count of zero or more and its exact time.',
      'errors.time_policy_missing':
        'Save a reporting timezone and day start before configuring counts.',
      'reasons.exterior_configuration_missing': 'The mall exterior doors have not been confirmed.',
    };
    const arabic: Record<string, string> = {
      eyebrow: 'حقائق الموقع المؤكدة',
      title: namespace === 'inventory.site.peopleCounting' ? 'إعداد عدّ الأشخاص' : 'أعداد الأشخاص',
      description: 'تظهر أعداد الأشخاص الحالية وحركة الأبواب وإجماليات يوم التقارير بشكل منفصل.',
      reportingDay: 'يوم التقارير {date}: {timezone}، يبدأ في {start}',
      reportingTimeUnavailable: 'المنطقة الزمنية ووقت بدء يوم التقارير غير متاحين',
      unavailable: 'غير متاح',
      safeFallback: 'لا يظهر أي رقم لأن المصدر المؤكد لم يُرجع إجابة صالحة.',
      selectSite: 'اختر موقعًا واحدًا',
      peopleHereNow: 'الأشخاص الموجودون هنا الآن',
      directAreaCount: 'عد مباشر للمنطقة',
      zeroAndUnavailable: 'يظهر الصفر الحقيقي بالرقم 0.',
      mallEstimate: 'العدد التقديري للأشخاص في المركز',
      estimateMethod: 'العدد عند بداية اليوم + الداخلون − الخارجون',
      latestMovement: 'آخر حركة',
      reportingDayTotals: 'إجماليات يوم التقارير',
      entered: 'دخلوا',
      exited: 'خرجوا',
      empty: 'لم يُرجع الموقع مناطق أو أبوابًا مهيأة لعد الأشخاص.',
      observedAt: 'تمت الملاحظة {value}',
      notReady: 'الإعداد غير مكتمل',
      'errors.boundary_set_missing': 'أضف مجموعة كاملة واحدة على الأقل من الحدود الخارجية.',
      'errors.coverage_unconfirmed': 'أكد اكتمال التغطية الخارجية وعدم تداخل الحدود.',
      'errors.opening_baseline_invalid': 'أدخل عدد بدء صحيحًا ووقته الدقيق.',
      'errors.time_policy_missing': 'احفظ المنطقة الزمنية ووقت بدء يوم التقارير قبل إعداد العدّ.',
      'reasons.exterior_configuration_missing': 'لم يتم تأكيد أبواب المركز الخارجية.',
    };
    const copy = mockLocale.startsWith('ar') ? arabic : english;
    return (copy[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? '');
  },
}));

jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ access: mockAccess, loading: false, error: null }),
}));

function fact(metric: OperatorFact['metric'], value: number | null): OperatorFact {
  return value === null
    ? {
        responseVersion: 'operator.fact.v1',
        contractVersion: 2,
        tenantId: 'tenant-a',
        metric,
        unit: metric.includes('crossings') ? 'crossings' : 'people',
        calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
        scope: { kind: 'site', id: 'site-a', label: 'Demo Mall' },
        observedAt: null,
        businessDate: null,
        timezone: null,
        timePolicyVersion: null,
        quality: { state: 'unknown', reason: 'not_configured' },
        source: null,
        status: 'unavailable',
        value: null,
        reason: 'not_configured',
      }
    : {
        responseVersion: 'operator.fact.v1',
        contractVersion: 2,
        tenantId: 'tenant-a',
        metric,
        unit: metric.includes('crossings') ? 'crossings' : 'people',
        calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
        scope: { kind: 'site', id: 'site-a', label: 'Demo Mall' },
        observedAt: '2026-04-17T12:00:00.000Z',
        businessDate: '2026-04-17',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
        quality: { state: 'good' },
        source: {
          perimeterOrBoundaryIds: ['fixture-boundary'],
          methodVersion: 'fixture-v1',
          exactness: 'direct_observation',
        },
        status: 'available',
        value,
      };
}

function fixture(): OperatorSiteFacts {
  const foodCourt = fact('area_people_count', 87);
  foodCourt.scope = { kind: 'named_area', id: 'food-court', label: 'Food Court' };
  const quiet = fact('area_people_count', 0);
  quiet.scope = { kind: 'named_area', id: 'quiet-area', label: 'Quiet Area' };
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: 'tenant-a',
    siteId: 'site-a',
    siteLabel: 'Demo Mall',
    reportingTime: {
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-04-17',
        startInclusive: '2026-04-17T01:30:00.000Z',
        endExclusive: '2026-04-18T01:30:00.000Z',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
      },
    },
    areas: [foodCourt, quiet],
    boundaries: [
      {
        boundarySetId: 'main-door',
        label: 'Main Door',
        latestActivity: {
          entries: fact('entry_crossings', 3),
          exits: fact('exit_crossings', 1),
        },
        businessDayTotals: {
          entries: fact('entry_crossings', 1245),
          exits: fact('exit_crossings', 1015),
        },
        mallOccupancyEstimate: fact('mall_occupancy_estimate', 230),
      },
    ],
  };
}

describe('OperatorFactsPanel', () => {
  it('keeps a floor estimate separate from an unavailable whole-site estimate', () => {
    const facts = fixture();
    facts.boundaries[0].mallOccupancyEstimate.scope = {
      kind: 'floor',
      id: 'floor-one',
      label: 'First floor',
    };
    facts.boundaries[0].label = 'First floor';
    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts, loading: false, error: null }),
    );
    expect(html).toContain('First floor');
    expect(html).toContain('data-testid="whole-site-estimate-unavailable"');
  });
  beforeEach(() => {
    mockLocale = 'en';
    mockAccess = {
      principalType: 'user',
      principalIds: ['admin-a'],
      roles: ['admin'],
      permissions: ['topology.polygons.write'],
      scopedPermissions: [],
    };
  });

  it('renders the Food Court and Main Door meanings without turning movement into occupancy', () => {
    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts: fixture(), loading: false, error: null }),
    );

    expect(html).toContain('data-testid="area-fact-food-court-value"');
    expect(html).toContain('>87<');
    expect(html).toContain('data-testid="area-fact-quiet-area-value"');
    expect(html).toContain('>0<');
    expect(html).toContain('data-testid="boundary-fact-main-door-estimate"');
    expect(html).toContain('>230<');
    expect(html).toContain('data-testid="boundary-fact-main-door-latest-entries"');
    expect(html).toContain('>3<');
    expect(html).toContain('data-testid="boundary-fact-main-door-latest-exits"');
    expect(html).toContain('>1<');
    expect(html).toContain('>1,245<');
    expect(html).toContain('>1,015<');
    expect(html).toContain('Asia/Kolkata');
    expect(html).toContain('07:00');
    expect(html).toContain('lg:grid-cols-2');
  });

  it('uses an explicit unavailable state when the owner answer cannot be loaded', () => {
    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts: null, loading: false, error: 'unavailable' }),
    );
    expect(html).toContain('data-testid="operator-facts-unavailable"');
    expect(html).toContain('Missing data is not shown as zero.');
  });

  it('shows a whole-site estimate as unavailable when Food Court exists without an entrance boundary', () => {
    const facts = fixture();
    facts.boundaries = [];

    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts, loading: false, error: null }),
    );

    expect(html).toContain('data-testid="area-fact-food-court-value"');
    expect(html).toContain('>87<');
    expect(html).toContain('data-testid="area-fact-quiet-area-value"');
    expect(html).toContain('>0<');
    expect(html).toContain('data-testid="whole-site-estimate-unavailable"');
    expect(html).toContain('data-testid="whole-site-estimate-value"');
    expect(html).toContain('>Unavailable<');
    expect(html).toContain('The mall exterior doors have not been confirmed.');
    expect(html).toContain('Add at least one complete exterior boundary set.');
    expect(html).toContain('data-testid="whole-site-estimate-setup-link"');
    expect(html).toContain('href="/en/admin/tools/drawing"');
    expect(html).toContain('>Review measurement configuration<');
  });

  it('keeps the unavailable explanation but hides setup navigation from a restricted viewer', () => {
    mockAccess = {
      principalType: 'user',
      principalIds: ['viewer-a'],
      roles: ['viewer'],
      permissions: ['analytics.global_kpis.read'],
      scopedPermissions: [],
    };
    const facts = fixture();
    facts.boundaries = [];

    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts, loading: false, error: null }),
    );

    expect(html).toContain('data-testid="whole-site-estimate-unavailable"');
    expect(html).toContain('Add at least one complete exterior boundary set.');
    expect(html).not.toContain('data-testid="whole-site-estimate-setup-link"');
    expect(html).not.toContain('href="/en/admin/tools/drawing"');
  });

  it('links an operator to setup when an existing entrance set is still incomplete', () => {
    const facts = fixture();
    const unavailableEstimate = fact('mall_occupancy_estimate', null);
    unavailableEstimate.reason = 'exterior_coverage_unconfirmed';
    unavailableEstimate.quality.reason = 'exterior_coverage_unconfirmed';
    facts.boundaries[0].mallOccupancyEstimate = unavailableEstimate;

    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts, loading: false, error: null }),
    );

    expect(html).toContain('data-testid="boundary-fact-main-door-estimate"');
    expect(html).toContain('>Unavailable<');
    expect(html).toContain('data-testid="boundary-fact-main-door-setup-required"');
    expect(html).toContain('Confirm complete exterior coverage and no overlapping boundaries.');
    expect(html).toContain('data-testid="boundary-fact-main-door-setup-link"');
    expect(html).not.toContain('data-testid="whole-site-estimate-unavailable"');
  });

  it('renders the same missing-estimate meaning in Arabic and preserves right-to-left direction', () => {
    mockLocale = 'ar';
    const facts = fixture();
    facts.boundaries = [];

    const html = renderToStaticMarkup(
      OperatorFactsPanel({ siteId: 'site-a', facts, loading: false, error: null }),
    );

    expect(html).toContain('dir="rtl"');
    expect(html).toContain('data-testid="whole-site-estimate-value"');
    expect(html).toContain('>غير متاح<');
    expect(html).toContain('لم يتم تأكيد أبواب المركز الخارجية.');
    expect(html).toContain('أضف مجموعة كاملة واحدة على الأقل من الحدود الخارجية.');
    expect(html).toContain('>مراجعة إعداد القياسات<');
    expect(html).toContain('data-testid="area-fact-quiet-area-value"');
    expect(html).toContain('>0<');
  });
});
