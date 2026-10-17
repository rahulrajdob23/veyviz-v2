// apps/mobile/tests/render/v2/insights-home.render.test.tsx
import React from 'react';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/translate';
import { act, render, fireEvent, within } from '@testing-library/react-native';
import { RefreshControl, ScrollView } from 'react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { InsightsHomeScreen } from '../../../src/redesign-v2/insights/InsightsHomeScreen';
import { palette } from '../../../src/redesign-v2/design-system/tokens';

const services = { sites: [{ id: 'site-1', name: 'Warehouse' }], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

const section = (overrides: Record<string, unknown> = {}) => ({
  status: 'available' as const,
  metrics: [] as { key: string; value: number }[],
  points: [] as { key: string | number; values: Record<string, number> }[],
  buckets: [] as { key: string; value: number; category?: string }[],
  cameras: [] as {
    id: string;
    // 'unknown' is what the captured production tenant sends for every camera it
    // has, so it has to be renderable here or the fixture proves nothing.
    status: 'online' | 'offline' | 'degraded' | 'unknown';
    siteId?: string;
  }[],
  ...overrides,
});

const response = {
  generatedAt: '2026-07-18T10:00:00.000Z',
  scope: {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    cameraIds: ['camera-1'],
    window: '7d',
    from: '2026-07-17T10:00:00.000Z',
    to: '2026-07-18T10:00:00.000Z',
  },
  sections: {
    overview: section({
      metrics: [{ key: 'totalVisitors', value: 14 }],
      points: [
        { key: '2026-07-13', values: { entries: 2, exits: 1, avg_occupancy: 87 } },
        { key: '2026-07-14', values: { entries: 4, exits: 2, peak_occupancy: 95 } },
      ],
    }),
    alerts: section({
      metrics: [{ key: 'total', value: 8 }],
      buckets: [
        { key: 'new', value: 6, category: 'status' },
        { key: 'closed', value: 2, category: 'status' },
        { key: 'crowd_threshold_exceeded', value: 5, category: 'category' },
        { key: 'high', value: 7, category: 'severity' },
      ],
    }),
    cameras: section({
      cameras: [
        { id: 'c1', status: 'online' as const, siteId: 'site-1' },
        { id: 'c2', status: 'online' as const, siteId: 'site-1' },
        { id: 'c3', status: 'online' as const, siteId: 'site-2' },
        { id: 'c4', status: 'offline' as const, siteId: 'site-2' },
        { id: 'c5', status: 'degraded' as const, siteId: 'site-2' },
      ],
    }),
    occupancy: section({
      status: 'partial',
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
    }),
    lpr: section({
      metrics: [
        { key: 'totalVisits', value: 312 },
        { key: 'monitoredHits', value: 4 },
      ],
    }),
  },
};

const operatorFact = (
  metric: 'area_people_count' | 'entry_crossings' | 'exit_crossings' | 'mall_occupancy_estimate',
  value: number,
  scope: { kind: 'named_area' | 'boundary' | 'site'; id: string; label: string },
) => ({
  responseVersion: 'operator.fact.v1' as const,
  contractVersion: 2 as const,
  tenantId: 'tenant-a',
  metric,
  value,
  status: 'available' as const,
  unit: metric.endsWith('_crossings') ? ('crossings' as const) : ('people' as const),
  calculation:
    metric === 'mall_occupancy_estimate'
      ? ('entry_exit_balance' as const)
      : ('direct_reading' as const),
  scope,
  observedAt: '2026-07-18T04:45:00.000Z',
  businessDate: '2026-07-18',
  timezone: 'Asia/Kolkata',
  timePolicyVersion: 3,
  quality: { state: 'good' as const, inputCoverage: 100 },
  source: {
    perimeterOrBoundaryIds: [scope.id],
    methodVersion: 'r1a.fixture.v1',
    exactness:
      metric === 'area_people_count'
        ? ('direct_observation' as const)
        : ('exact_post_cutover' as const),
  },
});

const operatorFacts = {
  responseVersion: 'operator.site-facts.v1' as const,
  tenantId: 'tenant-a',
  siteId: 'site-1',
  siteLabel: 'City Mall',
  reportingTime: {
    status: 'available' as const,
    ianaTimezone: 'Asia/Kolkata',
    businessDayStartsAt: '07:00',
    window: {
      businessDate: '2026-07-18',
      startInclusive: '2026-07-18T01:30:00.000Z',
      endExclusive: '2026-07-19T01:30:00.000Z',
      timezone: 'Asia/Kolkata',
      timePolicyVersion: 3,
    },
  },
  areas: [
    operatorFact('area_people_count', 87, {
      kind: 'named_area',
      id: 'food-court',
      label: 'Food Court',
    }),
    operatorFact('area_people_count', 0, {
      kind: 'named_area',
      id: 'atrium',
      label: 'Atrium',
    }),
    {
      ...operatorFact('area_people_count', 1, {
        kind: 'named_area' as const,
        id: 'cinema',
        label: 'Cinema',
      }),
      value: null,
      status: 'unavailable' as const,
      reason: 'operator_fact_configuration_missing',
      observedAt: null,
      businessDate: null,
      timezone: null,
      timePolicyVersion: null,
      quality: {
        state: 'unknown' as const,
        reason: 'operator_fact_configuration_missing',
      },
      source: null,
    },
  ],
  boundaries: [
    {
      boundarySetId: 'exterior',
      label: 'Main Door',
      latestActivity: {
        entries: operatorFact('entry_crossings', 3, {
          kind: 'boundary',
          id: 'exterior',
          label: 'Main Door',
        }),
        exits: operatorFact('exit_crossings', 1, {
          kind: 'boundary',
          id: 'exterior',
          label: 'Main Door',
        }),
      },
      businessDayTotals: {
        entries: operatorFact('entry_crossings', 1245, {
          kind: 'boundary',
          id: 'exterior',
          label: 'Main Door',
        }),
        exits: operatorFact('exit_crossings', 1015, {
          kind: 'boundary',
          id: 'exterior',
          label: 'Main Door',
        }),
      },
      mallOccupancyEstimate: operatorFact('mall_occupancy_estimate', 230, {
        kind: 'site',
        id: 'site-1',
        label: 'City Mall',
      }),
    },
  ],
};

const siteNames: ReadonlyMap<string, string> = new Map([['site-1', 'Central Warehouse']]);

const ready = (data: unknown = response) =>
  ({ status: 'ready', data, error: null, truncated: null }) as never;

function renderScreen(overrides: Record<string, unknown> = {}) {
  return wrap(
    <InsightsHomeScreen
      onRetry={jest.fn()}
      onSelectWindow={jest.fn()}
      siteId="site-1"
      siteNames={siteNames}
      peopleCountsState={ready(operatorFacts)}
      state={ready()}
      window="7d"
      {...overrides}
    />,
  );
}

describe('InsightsHomeScreen', () => {
  it('switches the rendered owner-emitted dwell caption EN to AR to EN without changing its numeric value or plate destination', async () => {
    const onViewPlates = jest.fn();
    const data = { ...response, sections: { ...response.sections, lpr: section({ metrics: [{ key: 'averageDwellMinutes', value: 7.5 }] }) } };
    const view = renderScreen({ state: ready(data), onViewPlates });
    expect(view.getByText('average dwell minutes')).toBeTruthy();
    expect(view.getByLabelText('average dwell minutes: 7.5')).toBeTruthy();
    await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
    expect(view.getByText('متوسط مدة البقاء بالدقائق')).toBeTruthy();
    expect(view.queryByText('average dwell minutes')).toBeNull();
    expect(view.getByLabelText('متوسط مدة البقاء بالدقائق: ٧٫٥')).toBeTruthy();
    expect(data.sections.lpr.metrics[0].value).toBe(7.5);
    // The existing plate action still opens the original route callback.
    await act(async () => { await changeAppLanguage('en', 'en-US'); });
    expect(view.getByLabelText('average dwell minutes: 7.5')).toBeTruthy();
    fireEvent.press(view.getByText('Open plate activity'));
    expect(onViewPlates).toHaveBeenCalledTimes(1);
  });

  beforeEach(async () => { await changeAppLanguage('en', 'en-US'); });
  afterEach(async () => { await changeAppLanguage('en', 'en-US'); });
  it('draws the distinct analytics cards and the typed people-count section', () => {
    const view = renderScreen();
    expect(view.getByText('Sampled movement history')).toBeTruthy();
    expect(
      view.getByText(
        'Approximate history from periodic samples. Do not use it as an exact entry, exit, or occupancy total.',
      ),
    ).toBeTruthy();
    expect(view.queryByText('Right now')).toBeNull();
    expect(view.getByText('Alert analytics')).toBeTruthy();
    expect(view.getByText('Camera availability')).toBeTruthy();
    expect(view.getByText('Number plates')).toBeTruthy();
    expect(view.getByText('People counts')).toBeTruthy();
    expect(view.queryByText('Occupancy')).toBeNull();
  });

  it('shows Food Court as a direct reading and keeps a real zero distinct from missing data', () => {
    const view = renderScreen();
    const foodCourt = within(view.getByTestId('insights-area-food-court'));
    expect(foodCourt.getByText('Food Court')).toBeTruthy();
    expect(foodCourt.getByTestId('insights-area-value-food-court').props.children).toBe('87');
    expect(foodCourt.getByText('Direct camera reading')).toBeTruthy();

    const atrium = within(view.getByTestId('insights-area-atrium'));
    expect(atrium.getByTestId('insights-area-value-atrium').props.children).toBe('0');
    expect(atrium.getByLabelText('Good')).toBeTruthy();

    const cinema = within(view.getByTestId('insights-area-cinema'));
    expect(cinema.getByTestId('insights-area-value-cinema').props.children).toBe('Unavailable');
    expect(cinema.queryByText('0')).toBeNull();
  });

  it('shows the whole-site estimate as unavailable when direct areas exist without an entrance boundary', () => {
    const view = renderScreen({
      peopleCountsState: ready({
        ...operatorFacts,
        boundaries: [],
      }),
    });

    const foodCourt = within(view.getByTestId('insights-area-food-court'));
    expect(foodCourt.getByTestId('insights-area-value-food-court').props.children).toBe('87');
    const atrium = within(view.getByTestId('insights-area-atrium'));
    expect(atrium.getByTestId('insights-area-value-atrium').props.children).toBe('0');

    const estimate = within(view.getByTestId('insights-whole-site-estimate-unavailable'));
    expect(estimate.getByText('City Mall')).toBeTruthy();
    expect(estimate.getByText('Mall people estimate')).toBeTruthy();
    expect(estimate.getByTestId('insights-whole-site-estimate-value').props.children).toBe(
      'Unavailable',
    );
    expect(
      estimate.getByText('The exterior entrances and exits have not been confirmed.'),
    ).toBeTruthy();
    expect(
      estimate.getByText(
        'Setup incomplete. Add and confirm every exterior entrance and exit before using a whole-site estimate.',
      ),
    ).toBeTruthy();
    expect(estimate.queryByText('4')).toBeNull();
    expect(estimate.queryAllByRole('button')).toHaveLength(0);
  });

  it('keeps Main Door movement, reporting-day totals and site estimate separate', () => {
    const view = renderScreen();
    const boundary = within(view.getByTestId('insights-boundary-exterior'));
    expect(boundary.getByText('Main Door')).toBeTruthy();

    const estimate = within(view.getByTestId('insights-mall-estimate-exterior'));
    expect(estimate.getByText('Mall people estimate')).toBeTruthy();
    expect(estimate.getByText('230')).toBeTruthy();
    expect(estimate.queryByText('4')).toBeNull();
    expect(estimate.getByText('Opening count + entries − exits')).toBeTruthy();

    const latest = within(view.getByTestId('insights-latest-movement-exterior'));
    expect(latest.getByText('3')).toBeTruthy();
    expect(latest.getByText('1')).toBeTruthy();
    const reportingDay = within(view.getByTestId('insights-reporting-day-exterior'));
    expect(reportingDay.getByText('1,245')).toBeTruthy();
    expect(reportingDay.getByText('1,015')).toBeTruthy();
    expect(view.getByTestId('insights-reporting-time').props.children).toBe(
      'Asia/Kolkata · day starts 07:00',
    );
    expect(view.queryByText('people here now')).toBeNull();
  });

  it('shows people-count permission and load failures without inventing numbers', () => {
    const denied = renderScreen({
      peopleCountsState: { status: 'denied', data: null, error: null, truncated: null },
    });
    expect(denied.getByText('Your account cannot view people counts for this site.')).toBeTruthy();
    expect(denied.queryByText('Food Court')).toBeNull();

    const failed = renderScreen({
      peopleCountsState: { status: 'error', data: null, error: null, truncated: null },
    });
    expect(
      failed.getByText('People counts could not be loaded. Pull down to try again.'),
    ).toBeTruthy();
    expect(failed.queryByText('Food Court')).toBeNull();
  });

  it('renders the repaired section in Arabic with RTL flow and localized digits', async () => {
    await changeAppLanguage('ar', 'ar-EG');
    const view = renderScreen({ onReviewAlerts: jest.fn() });
    const heading = view.getByText('أعداد الأشخاص');
    expect(heading.props.style).toEqual(
      expect.objectContaining({ textAlign: 'right', writingDirection: 'rtl' }),
    );
    expect(view.getByLabelText('٧ أيام')).toBeTruthy();
    expect(view.getAllByText('قراءة مباشرة من الكاميرا').length).toBeGreaterThan(0);
    expect(view.getAllByText('غير متاح').length).toBeGreaterThan(0);
    expect(view.getByText('٢٣٠')).toBeTruthy();
    expect(view.getByText('سجل حركة تقريبي')).toBeTruthy();
    expect(
      view.getByText(
        'سجل تقريبي من عينات دورية. لا تستخدمه كإجمالي دقيق للدخول أو الخروج أو عدد الأشخاص الموجودين.',
      ),
    ).toBeTruthy();
    expect(view.getByText('آخر ٧ أيام')).toBeTruthy();
    expect(view.getByText('تحليلات التنبيهات')).toBeTruthy();
    expect(view.getByText('توفر الكاميرات')).toBeTruthy();
    expect(view.getByText('لوحات المركبات')).toBeTruthy();
    expect(view.getByText('مراجعة التنبيهات')).toBeTruthy();
    expect(view.queryByText('Alert analytics')).toBeNull();
    expect(view.getAllByTestId('insights-trend-chart')[0].props.style.direction).toBe('ltr');
  });

  it('keeps the missing whole-site estimate and setup guidance right-to-left in Arabic', async () => {
    await changeAppLanguage('ar', 'ar-EG');
    const view = renderScreen({
      peopleCountsState: ready({
        ...operatorFacts,
        boundaries: [],
      }),
    });
    const estimate = within(view.getByTestId('insights-whole-site-estimate-unavailable'));

    expect(estimate.getByTestId('insights-whole-site-estimate-value').props.children).toBe(
      'غير متاح',
    );
    expect(estimate.getByText('لم يتم تأكيد المداخل والمخارج الخارجية.')).toBeTruthy();
    const guidance = estimate.getByText(
      'الإعداد غير مكتمل. أضف كل مدخل ومخرج خارجي وأكّد إعداده قبل استخدام تقدير الموقع بالكامل.',
    );
    expect(guidance.props.style).toEqual(
      expect.objectContaining({ textAlign: 'right', writingDirection: 'rtl' }),
    );
    const atrium = within(view.getByTestId('insights-area-atrium'));
    expect(atrium.getByTestId('insights-area-value-atrium').props.children).toBe('٠');
    expect(estimate.queryAllByRole('button')).toHaveLength(0);
  });

  it('says how fresh the figures are and whether anything is missing', () => {
    const view = renderScreen();
    // The retired legacy occupancy field is not a visible card and cannot make
    // the remaining visible analytics claim they are incomplete.
    expect(view.getByText(/^Updated .+ · Complete$/)).toBeTruthy();
  });

  it('offers the window control the design draws, and reports the choice', () => {
    const onSelectWindow = jest.fn();
    const view = renderScreen({ onSelectWindow });
    expect(view.getByLabelText('24h')).toBeTruthy();
    expect(view.getByLabelText('7 days')).toBeTruthy();
    fireEvent.press(view.getByLabelText('30 days'));
    expect(onSelectWindow).toHaveBeenCalledWith('30d');
  });

  it('states the window every headline figure belongs to', () => {
    const view = renderScreen();
    expect(view.getByText('Last 7 days')).toBeTruthy();
    // Alerts and plates keep their exact answered-window wording.
    expect(view.getAllByText('Covering the last 7 days').length).toBe(2);
  });

  it('gives the camera count a denominator, a percentage and a per-site split', () => {
    const view = renderScreen();
    expect(view.getByText('3 of 5 cameras available')).toBeTruthy();
    expect(view.getByText('60%')).toBeTruthy();
    expect(view.getByText('By site')).toBeTruthy();
    expect(view.getByText('Central Warehouse')).toBeTruthy();
    expect(view.getByText('2 of 2')).toBeTruthy();
    // A site with no name on this account is named in words, never by its id.
    expect(view.getByText('Site not named')).toBeTruthy();
    expect(view.queryByText(/site-2/)).toBeNull();
  });

  it('separates what triggered the alerts from how serious they are', () => {
    const view = renderScreen();
    expect(view.getByText('What triggered them')).toBeTruthy();
    expect(view.getByText('How serious')).toBeTruthy();
    // The wire's own machine key never reaches the screen.
    expect(view.getByText('Crowd threshold exceeded')).toBeTruthy();
    expect(view.queryByText('crowd_threshold_exceeded')).toBeNull();
    // 6 new + 2 closed: only the unfinished ones imply a task.
    expect(view.getByText('still open')).toBeTruthy();
  });

  it('labels a trend by its day, never by a raw key or a bare position number', () => {
    const view = renderScreen();
    expect(view.getByLabelText('Mon: 3')).toBeTruthy();
    expect(view.getByLabelText('Tue: 6')).toBeTruthy();
  });

  it('flags a partial section as incomplete rather than hiding it', () => {
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          alerts: { ...response.sections.alerts, status: 'partial' },
        },
      }),
    });
    expect(view.getByText('Partial')).toBeTruthy();
    expect(view.getByText('Some of this could not be loaded.')).toBeTruthy();
  });

  it('says one section could not load instead of blanking the cards that still render', () => {
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          lpr: section({ status: 'unavailable', reason: 'unreadable' }),
        },
      }),
    });
    // The other visible cards are still there...
    expect(view.getByText('Sampled movement history')).toBeTruthy();
    expect(view.getByText('Alert analytics')).toBeTruthy();
    expect(view.getByText('Camera availability')).toBeTruthy();
    // ...and the fifth says plainly it is missing, naming the card, not the reason.
    expect(view.getByText('Number plates')).toBeTruthy();
    expect(view.getByText('This part could not be loaded right now.')).toBeTruthy();
    expect(view.queryByText('unreadable')).toBeNull();
  });

  it('drops a section the account is not entitled to, never as an empty card', () => {
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          lpr: section({ status: 'unavailable', reason: 'disabled' }),
        },
      }),
    });
    expect(view.queryByText('Number plates')).toBeNull();
  });

  it('blames the permission, not the site, when every card is walled off', () => {
    const forbidden = section({ status: 'unavailable', reason: 'forbidden' });
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          overview: forbidden,
          alerts: forbidden,
          cameras: forbidden,
          occupancy: forbidden,
          lpr: forbidden,
        },
      }),
    });
    expect(view.getByText('Not available to you')).toBeTruthy();
    expect(view.queryByText(/Once activity is recorded/)).toBeNull();
  });

  it('blames the missing cameras, not a quiet week, when there are none in scope', () => {
    const off = section({ status: 'unavailable', reason: 'disabled' });
    const view = renderScreen({
      state: ready({
        ...response,
        sections: { overview: off, alerts: off, cameras: section(), occupancy: off, lpr: off },
      }),
    });
    expect(view.getByText('No cameras here yet')).toBeTruthy();
  });

  it('shows the real no-cameras wire shape as "no cameras", not five false load failures', () => {
    // This is what the server actually sends when a site has no cameras in
    // scope at all: every one of the five sections unavailable with the same
    // reason (mobile-experience.service.ts, camera_scope_empty) - not the
    // four-disabled-plus-one-empty shape above, which the server never sends.
    const empty = section({ status: 'unavailable', reason: 'camera_scope_empty' });
    const view = renderScreen({
      state: ready({
        ...response,
        sections: { overview: empty, alerts: empty, cameras: empty, occupancy: empty, lpr: empty },
      }),
    });
    expect(view.getByText('No cameras here yet')).toBeTruthy();
    expect(view.queryByText('This part could not be loaded right now.')).toBeNull();
  });

  it('says the account has no site at all rather than pointing at a selector with nothing in it', () => {
    const view = renderScreen({ siteId: null });
    expect(view.getByText('No sites to report on')).toBeTruthy();
  });

  it('names the site the figures are about when the app chose it', () => {
    const view = renderScreen({
      scopeLabel: 'Showing Warehouse — insights cover one site at a time',
    });
    expect(view.getByText('Showing Warehouse — insights cover one site at a time')).toBeTruthy();
  });

  it("shows the two planned panels in the owner's words, never the internal service name or ticket language", () => {
    const view = renderScreen();
    expect(view.getByText('People watchlist analytics')).toBeTruthy();
    expect(view.getByText('Business & region comparison')).toBeTruthy();
    expect(view.getAllByText('Planned').length).toBeGreaterThanOrEqual(2);
    expect(view.getByText(/Watchlist matches still appear in your Alerts/)).toBeTruthy();
    expect(view.getByText(/Comparing one site against another is not available/)).toBeTruthy();
    // The design's own copy for these two panels names an internal backend
    // service and says "contract"/"aggregates" - neither belongs on screen.
    expect(view.queryByText(/Mobile Experience/)).toBeNull();
    expect(view.queryByText(/contract/)).toBeNull();
    expect(view.queryByText(/aggregates/)).toBeNull();
  });

  it('never shows the planned panels while the real data failed to load', () => {
    // A confident "this feature exists" card must not sit under an error -
    // the failure is the thing the owner needs to see first.
    const view = renderScreen({
      state: { status: 'offline', data: null, error: null, truncated: null } as never,
    });
    expect(view.queryByText('People watchlist analytics')).toBeNull();
    expect(view.queryByText('Business & region comparison')).toBeNull();
  });

  it('never shows a previous-period figure or a change percentage it cannot source', () => {
    const view = renderScreen();
    expect(view.queryByText(/prev /)).toBeNull();
    expect(view.queryByText(/vs last/)).toBeNull();
    expect(view.queryByText(/Top contributor/)).toBeNull();
  });

  it('tells the user it is offline rather than showing an empty dashboard', () => {
    const view = renderScreen({
      state: { status: 'offline', data: null, error: null, truncated: null } as never,
    });
    expect(view.getByText("You're offline")).toBeTruthy();
  });

  it('colours the camera ring by the figure inside it, not always green', () => {
    // Fixture: 3 online of 5 (60%), one offline, one paused - the ring must
    // read as a caution, not "all good", or the colour contradicts the count.
    const view = renderScreen();
    const ring = view.getByLabelText('60 percent available');
    expect(ring.props.style).toEqual(
      expect.objectContaining({ borderColor: palette.dark.warning }),
    );
  });

  it('draws the ring healthy only when every camera is actually up', () => {
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          cameras: section({
            cameras: [
              { id: 'c1', status: 'online' as const, siteId: 'site-1' },
              { id: 'c2', status: 'online' as const, siteId: 'site-1' },
            ],
          }),
        },
      }),
    });
    const ring = view.getByLabelText('100 percent available');
    expect(ring.props.style).toEqual(
      expect.objectContaining({ borderColor: palette.dark.healthy }),
    );
  });

  it('draws the ring as a danger colour, not a caution, once most cameras are down', () => {
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          cameras: section({
            cameras: [
              { id: 'c1', status: 'online' as const, siteId: 'site-1' },
              { id: 'c2', status: 'offline' as const, siteId: 'site-1' },
              { id: 'c3', status: 'offline' as const, siteId: 'site-1' },
              { id: 'c4', status: 'offline' as const, siteId: 'site-1' },
              { id: 'c5', status: 'offline' as const, siteId: 'site-1' },
            ],
          }),
        },
      }),
    });
    const ring = view.getByLabelText('20 percent available');
    expect(ring.props.style).toEqual(expect.objectContaining({ borderColor: palette.dark.danger }));
  });

  it('calls a degraded camera "not working properly", the same words Home uses, never "paused"', () => {
    // "Paused, not down" claimed a deliberate, harmless choice for what the wire
    // calls 'degraded' - a fault. Home's SiteOverviewScreen calls the identical
    // camera "Camera not working properly"; this card must agree with it.
    const view = renderScreen();
    expect(view.getByText('1 more not working properly')).toBeTruthy();
    expect(view.queryByText(/paused/i)).toBeNull();
  });

  it('names the whole estate when some cameras did not report, so the ratio cannot be read as the total', () => {
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          cameras: section({
            cameras: [
              { id: 'c1', status: 'online' as const, siteId: 'site-1' },
              { id: 'c2', status: 'online' as const, siteId: 'site-1' },
              { id: 'c3', status: 'unknown' as const, siteId: 'site-2' },
              { id: 'c4', status: 'unknown' as const, siteId: 'site-2' },
            ],
          }),
        },
      }),
    });
    expect(view.getByText('2 of 2 cameras available')).toBeTruthy();
    expect(view.getByText('2 of 4 cameras did not report their status')).toBeTruthy();
    // Every camera that answered is up, so the ring reads 100% - and it is still
    // a caution, because a camera nobody reported on is not one we can call fine.
    expect(view.getByLabelText('100 percent available').props.style).toEqual(
      expect.objectContaining({ borderColor: palette.dark.warning }),
    );
    // And the site that went entirely quiet still has a row of its own.
    expect(view.getByText('Site not named')).toBeTruthy();
    expect(view.getByText('2 not reported')).toBeTruthy();
  });

  it('shows no availability figure at all when not one camera reported its health', () => {
    // The captured production tenant sends exactly this. "0% available" would be
    // an outage the wire never claimed, and "null%" would be a bug on screen.
    const view = renderScreen({
      state: ready({
        ...response,
        sections: {
          ...response.sections,
          cameras: section({
            cameras: [
              { id: 'c1', status: 'unknown' as const, siteId: 'site-1' },
              { id: 'c2', status: 'unknown' as const, siteId: 'site-1' },
              { id: 'c3', status: 'unknown' as const, siteId: 'site-1' },
            ],
          }),
        },
      }),
    });
    expect(
      view.getByText(
        '3 cameras — none of them reported whether it is working, so there is no availability figure to show.',
      ),
    ).toBeTruthy();
    expect(view.queryByText(/percent available/)).toBeNull();
    expect(view.queryByText(/null/)).toBeNull();
    expect(view.queryByText(/0%/)).toBeNull();
  });

  it('withholds the percentage for a capped page of cameras instead of guessing one', () => {
    // Above 100 cameras the array itself is an incomplete page (mobile-v1.ts caps
    // it), so a percentage counted from it is a guess dressed up as a fact.
    const cameras = Array.from({ length: 100 }, (_, index) => ({
      id: `c${index}`,
      status: 'online' as const,
      siteId: 'site-1',
    }));
    const view = renderScreen({
      state: ready({
        ...response,
        sections: { ...response.sections, cameras: section({ cameras }) },
      }),
    });
    expect(
      view.getByText(
        'At least 100 cameras — this account has too many to show an exact available count on the phone.',
      ),
    ).toBeTruthy();
    expect(view.queryByText(/percent available/)).toBeNull();
    expect(view.queryByText(/cameras available/)).toBeNull();
  });

  it('hands the owner straight to Alerts or Plates instead of leaving them to close the overlay and find the tab themselves', () => {
    const onReviewAlerts = jest.fn();
    const onViewPlates = jest.fn();
    const view = renderScreen({ onReviewAlerts, onViewPlates });

    fireEvent.press(view.getByText('Review alerts'));
    expect(onReviewAlerts).toHaveBeenCalledTimes(1);

    fireEvent.press(view.getByText('View plates'));
    expect(onViewPlates).toHaveBeenCalledTimes(1);

    fireEvent.press(view.getByText('Open filtered alerts'));
    expect(onReviewAlerts).toHaveBeenCalledTimes(2);

    fireEvent.press(view.getByText('Open plate activity'));
    expect(onViewPlates).toHaveBeenCalledTimes(2);
  });

  it('lets the owner pull down on the overlay to get a newer figure instead of closing and re-opening it', () => {
    const onRetry = jest.fn();
    const view = renderScreen({ onRetry, state: { ...ready(), refreshing: true } });
    const control = view.UNSAFE_getByType(RefreshControl);
    // `refreshing: true` on the resource must actually spin the pull gesture,
    // not just be plumbed through and ignored.
    expect(control.props.refreshing).toBe(true);
    control.props.onRefresh();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps the window switch and the freshness line out of the scroller, so scrolling to the bottom card never hides them', () => {
    const view = renderScreen();
    // Both are on screen at all...
    expect(view.getByLabelText('24h')).toBeTruthy();
    expect(view.getByText(/^Updated .+ ·/)).toBeTruthy();
    // ...but neither is a descendant of the ScrollView any more - they used to
    // be its first two children, which is exactly what let them scroll away
    // once the owner reached the bottom card.
    const scrollView = view.UNSAFE_getByType(ScrollView);
    expect(within(scrollView).queryByLabelText('24h')).toBeNull();
    expect(within(scrollView).queryByText(/^Updated .+ ·/)).toBeNull();
  });

  // The pinned "may be out of date" banner and the pinned
  // "Updated ... · Complete"/"Some parts missing" line sit right next to each
  // other in the same header. "Complete" describes the OLD payload's
  // own section coverage, so printed beside a stale warning it reads as a
  // contradictory current-success message. The freshness line steps aside
  // while the data is stale rather than arguing with the warning above it.
  it('does not claim freshness beside a "may be out of date" warning', () => {
    const view = renderScreen({
      state: {
        status: 'stale',
        data: response,
        error: null,
        truncated: null,
        stale: true,
      } as never,
    });
    expect(view.getByText('Showing saved information · may be out of date')).toBeTruthy();
    expect(view.queryByText(/^Updated .+ ·/)).toBeNull();
  });

  it('shows no way out of the overlay when the caller gives it nowhere to go', () => {
    const view = renderScreen();
    expect(view.queryByText('Review alerts')).toBeNull();
    expect(view.queryByText('View plates')).toBeNull();
    expect(view.queryByText('Open filtered alerts')).toBeNull();
    expect(view.queryByText('Open plate activity')).toBeNull();
  });
});
