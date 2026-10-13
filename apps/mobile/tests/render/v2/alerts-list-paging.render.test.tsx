// apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx
//
// The queue was pinned to page one, so this tenant's twenty-eight oldest alerts
// could not be reached by any gesture at all. These assert what the owner can
// now get to, not that a page number was incremented.
//
// The queue is a FlatList now, because building all seventy-eight cards up front
// is what froze the tab on open. That means only the cards near the top of the
// list are mounted under jest, which never gives the list a viewport
// (VirtualizedList._adjustCellsAroundViewport bails out while visibleLength is
// 0, so it keeps the initial window). So "the older alert is reachable" is
// asserted the way the owner would actually check it on the phone: type it into
// the search box, which narrows the alerts already loaded and nothing else. A
// row that is not loaded reads back as "no loaded alerts match"; a row that is
// loaded reads back as itself.
import React from 'react';
import { Pressable, Text } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

// useConnectivity loads this lazily; the installed native module has no native
// side under jest, so it is stubbed to report "online" rather than throwing
// partway through every fetch.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import { useAlerts, useAlertFacets } from '../../../src/redesign-v2/alerts/useAlerts';
import { toAlertQuery, toSeverityFacetQuery, toCategoryFacetQuery } from '../../../src/redesign-v2/alerts/alertFilters';
import type { MobileAlertFilters } from '../../../src/services/veyvizPorts';
import type {
  AlertChip,
  AlertSeverityFilterKey,
} from '../../../src/redesign-v2/alerts/alertFilters';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const CHIPS: AlertChip<AlertSeverityFilterKey>[] = [
  { key: null, label: 'All', count: null, selected: true, tone: 'neutral' },
];

const names = { camera: new Map(), site: new Map(), zone: new Map() };

// The row shape the wire actually sends, with a real status from the real
// vocabulary (new | ack | closed - there is no "open").
function row(index: number) {
  return {
    id: `alert-${index}`,
    title: `Alert ${index}`,
    severity: 'high',
    status: 'new',
    hasPreview: false,
    hasClip: false,
  };
}

function range(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, offset) => row(from + offset));
}

// The captured rollup for tenant kgf-studio: 78 alerts against the API's own
// 50-row page. Page two deliberately repeats the last row of page one, which is
// what happens on a live queue when a newer alert lands between the two fetches
// and shifts every row down by one.
function buildServices(pages: Record<number, ReturnType<typeof row>[]>, total?: number) {
  return {
    api: {
      getAlerts: jest.fn((_session: unknown, _siteId: unknown, page: number, _filters?: MobileAlertFilters, _signal?: AbortSignal) =>
        Promise.resolve({
          ok: true as const,
          data: pages[page] ?? [],
          meta: total === undefined ? {} : { page, limit: 50, total },
        }),
      ),
    },
    session: {},
    names,
    sites: [],
    onOpenAccount: jest.fn(),
  };
}

const noop = () => undefined;

function Harness() {
  const state = useAlerts({});
  return (
    <>
      <AlertsListScreen
        categoryChips={CHIPS}
        criticalCount={null}
        filterActive={false}
        hasMore={state.hasMore}
        onLoadMore={state.loadMore}
        onOpenAlert={noop}
        onOpenFilter={noop}
        onRetry={state.reload}
        onSelectCategory={noop}
        onSelectSeverity={noop}
        severityChips={CHIPS}
        state={state}
      />
      {/* Not a real screen control - stands in for what AlertsNavigator's focus
          effect now calls when the owner comes back from an alert, so this file
          can prove the hook's contract without standing up react-navigation's
          focus/blur machinery. */}
      <Pressable accessibilityLabel="refresh loaded pages" onPress={state.refresh}>
        <Text>refresh</Text>
      </Pressable>
    </>
  );
}

function wrap(services: unknown) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ScopeProvider>
          <Harness />
        </ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

// Types a term into the Alerts search box, which only ever narrows the alerts
// already loaded. It is how this file asks "is that alert in the queue yet?".
function searchFor(view: ReturnType<typeof wrap>, term: string) {
  fireEvent.changeText(view.getByLabelText('Search alerts'), term);
}

// A bare hook probe, not the screen. It reads the hook's own paging contract
// (which page was asked for, and when) without the queue's chrome in the way;
// what the owner sees when an older page fails is asserted through the real
// screen further down.
function PagingProbe() {
  const state = useAlerts({});
  const ids = state.data ? state.data.map((item) => item.id).join('|') : 'no-data';
  return (
    <>
      <Text>{state.status}</Text>
      <Text>{state.hasMore ? 'has-more' : 'no-more'}</Text>
      <Text>{ids}</Text>
      <Pressable accessibilityLabel="load-more" onPress={state.loadMore}>
        <Text>load-more</Text>
      </Pressable>
    </>
  );
}

function wrapProbe(services: unknown) {
  return render(
    <ServicesProvider value={services as never}>
      <PagingProbe />
    </ServicesProvider>,
  );
}

function FilterProbe({ status = 'new,ack', from = 100, to = 200 }) {
  const filters = { siteId: 'site-hq', zoneId: 'zone-gate', category: 'security', severity: 'high' as const };
  const bounds = { cameraId: 'camera-gate', status, from, to };
  const state = useAlerts({ ...toAlertQuery(filters), ...bounds }, filters.siteId);
  useAlertFacets({ ...toSeverityFacetQuery(filters), ...bounds }, filters.siteId);
  useAlertFacets({ ...toCategoryFacetQuery(filters), ...bounds }, filters.siteId);
  return (
    <>
      <Text>{state.status}</Text>
      <Text>{state.data?.map((item) => item.id).join('|')}</Text>
      <Pressable accessibilityLabel="load-more" onPress={state.loadMore}><Text>load-more</Text></Pressable>
      <Pressable accessibilityLabel="refresh" onPress={state.refresh}><Text>refresh</Text></Pressable>
    </>
  );
}

describe('active alert request filters', () => {
  function buildFilteredServices() {
    const services = buildServices({ 1: range(1, 50), 2: range(51, 78) }, 78);
    return {
      ...services,
      api: {
        ...services.api,
        getAlertAggregate: jest.fn((_session: unknown, _siteId: unknown, _filters: MobileAlertFilters) =>
          Promise.resolve({ ok: true as const, data: { bySeverity: [], byCategory: [] } })),
      },
    };
  }

  it('forwards active statuses and explicit bounds for list, facets, pagination and background refresh', async () => {
    const services = buildFilteredServices();
    const view = render(<ServicesProvider value={services as never}><FilterProbe /></ServicesProvider>);
    await waitFor(() => expect(view.getByText('partial')).toBeTruthy());
    const place = { zoneId: 'zone-gate', cameraId: 'camera-gate', status: 'new,ack', from: 100, to: 200 };
    expect(services.api.getAlerts).toHaveBeenCalledWith(
      services.session, 'site-hq', 1,
      expect.objectContaining({ ...place, category: 'security', severity: 'high' }), expect.any(AbortSignal),
    );
    expect(services.api.getAlertAggregate).toHaveBeenCalledWith(
      services.session, 'site-hq', expect.objectContaining({ ...place, category: 'security' }),
    );
    expect(services.api.getAlertAggregate).toHaveBeenCalledWith(
      services.session, 'site-hq', expect.objectContaining(place),
    );
    for (const call of services.api.getAlertAggregate.mock.calls) expect(call[2].severity).toBeUndefined();
    expect(services.api.getAlertAggregate.mock.calls.some((call) => call[2].category === undefined)).toBe(true);

    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText(/alert-78$/)).toBeTruthy());
    expect(view.getByText('ready')).toBeTruthy();
    expect(services.api.getAlerts).toHaveBeenCalledWith(
      services.session, 'site-hq', 2,
      expect.objectContaining({ ...place, category: 'security', severity: 'high' }), expect.any(AbortSignal),
    );
    services.api.getAlerts.mockClear();
    fireEvent.press(view.getByLabelText('refresh'));
    await waitFor(() => expect(services.api.getAlerts).toHaveBeenCalledTimes(2));
    expect(services.api.getAlerts.mock.calls.map((call) => call[2]).sort()).toEqual([1, 2]);
    for (const call of services.api.getAlerts.mock.calls) {
      expect(call[1]).toBe('site-hq');
      expect(call[3]).toEqual(expect.objectContaining({ ...place, category: 'security', severity: 'high' }));
    }
  });

  it.each([
    { status: 'closed', from: 100, to: 200 },
    { status: 'new,ack', from: 110, to: 200 },
    { status: 'new,ack', from: 100, to: 210 },
  ])('restarts at page one and refetches facets when the query changes to %o', async (bounds) => {
    const services = buildFilteredServices();
    const view = render(<ServicesProvider value={services as never}><FilterProbe /></ServicesProvider>);
    await waitFor(() => expect(view.getByText('partial')).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText(/alert-78$/)).toBeTruthy());
    expect(view.getByText('ready')).toBeTruthy();
    services.api.getAlerts.mockClear();
    services.api.getAlertAggregate.mockClear();
    view.rerender(<ServicesProvider value={services as never}><FilterProbe {...bounds} /></ServicesProvider>);
    await waitFor(() => expect(view.getByText('partial')).toBeTruthy());
    expect(services.api.getAlerts.mock.calls.map((call) => call[2])).toEqual([1]);
    expect(services.api.getAlerts.mock.calls[0][3]).toEqual(expect.objectContaining(bounds));
    expect(view.queryByText(/alert-78$/)).toBeNull();
    expect(services.api.getAlertAggregate).toHaveBeenCalledTimes(2);
    for (const call of services.api.getAlertAggregate.mock.calls) expect(call[2]).toEqual(expect.objectContaining(bounds));
  });
});

describe('the Alerts queue past the first page', () => {
  it('reaches the alerts beyond the first page, and shows the repeated row only once', async () => {
    const services = buildServices({ 1: range(1, 50), 2: range(50, 77) }, 78);
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Alert 1')).toBeTruthy());
    // The whole finding, stated as the owner sees it: the older alerts are not
    // in the queue and nothing in the app can bring them there.
    searchFor(view, 'Alert 77');
    expect(view.queryByText('Alert 77')).toBeNull();
    expect(view.getByText('No loaded alerts match "Alert 77".')).toBeTruthy();
    searchFor(view, '');

    fireEvent.press(view.getByLabelText('Show older'));

    // Nothing left to fetch, so nothing is offered. The wait polls on a bare
    // throw rather than on `expect(...).toBeNull()`, because a failed poll of
    // that matcher prints the element it received - the whole rendered queue,
    // serialised again every fifty milliseconds, which is what used to make
    // this look like a slow app instead of a slow assertion. The same
    // expectation is stated for real the moment the wait ends.
    await waitFor(() => {
      if (view.queryByLabelText('Show older') !== null) throw new Error('still offered');
    });
    expect(view.queryByLabelText('Show older')).toBeNull();

    // The oldest alert on the tenant's queue is now in the list.
    searchFor(view, 'Alert 77');
    expect(view.getByText('Alert 77')).toBeTruthy();
    // The alert that appears on both pages appears once on screen.
    searchFor(view, 'Alert 50');
    expect(view.getAllByText('Alert 50')).toHaveLength(1);
    // The first page is still there - "Show older" adds to the queue, it does
    // not replace it.
    searchFor(view, '');
    expect(view.getByText('Alert 1')).toBeTruthy();

    expect(services.api.getAlerts.mock.calls.map((call) => call[2])).toEqual([1, 2]);
  });

  it('never offers older alerts when the server has already sent them all', async () => {
    const services = buildServices({ 1: range(1, 5) }, 5);
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Alert 5')).toBeTruthy());
    expect(view.queryByLabelText('Show older')).toBeNull();
  });

  it('still offers older alerts on a full page when the server sends no total', async () => {
    // Without a count from the server a full page is the only honest signal that
    // there is more, and it must not be mistaken for "this is everything".
    const services = buildServices({ 1: range(1, 50), 2: range(51, 60) });
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Alert 1')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));

    // A short second page means the server ran out, so the offer is withdrawn.
    // Polled on a bare throw for the reason given on the other "Show older"
    // wait above.
    await waitFor(() => {
      if (view.queryByLabelText('Show older') !== null) throw new Error('still offered');
    });
    expect(view.queryByLabelText('Show older')).toBeNull();
    searchFor(view, 'Alert 60');
    expect(view.getByText('Alert 60')).toBeTruthy();
  });

  // A failed "Show older" used to advance the page cursor anyway, so the fifty
  // alerts on the page that failed were never asked for again - nothing on
  // screen said why the count stopped growing. Same guard, same reasoning, as
  // useRecordings.ts's own loadMore. Proven against the bare hook because it is
  // the hook's rule: which page the next press asks for.
  it('retries the page that failed instead of silently skipping the alerts on it', async () => {
    let secondPageAttempts = 0;
    const getAlerts = jest.fn((_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) {
        return Promise.resolve({ ok: true as const, data: range(1, 50), meta: { total: 78 } });
      }
      secondPageAttempts += 1;
      if (secondPageAttempts === 1) {
        return Promise.resolve({
          ok: false as const,
          error: { code: 'request_failed', message: 'no', retryable: true },
        });
      }
      return Promise.resolve({ ok: true as const, data: range(51, 78), meta: { total: 78 } });
    });
    const services = {
      api: { getAlerts },
      session: {},
      names,
      sites: [],
      onOpenAccount: jest.fn(),
    };
    const view = wrapProbe(services);

    await waitFor(() => expect(view.getByText('has-more')).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));

    // The fetch for page two failed.
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(2));

    // Pressing again after the failure has to ask for page two again, not
    // page three - page three would leave the twenty-eight alerts on page
    // two missing for good, with nothing on screen saying so. This is only
    // reachable at all because the failed fetch did not advance the cursor.
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(3));
    expect(getAlerts.mock.calls.map((call) => call[2])).toEqual([1, 2, 2]);

    await waitFor(() => expect(view.getByText(/alert-78$/)).toBeTruthy());
  });

  // The whole queue used to be handed over to "Could not load" when the older
  // page failed: the fifty alerts the owner had already pulled in disappeared,
  // because asking for page two rebuilds the loader and that looked, to the
  // shared resource hook, like a brand new question.
  it('keeps the alerts already on screen when the older page fails, and says which ones are missing', async () => {
    let secondPageAttempts = 0;
    const getAlerts = jest.fn((_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) {
        return Promise.resolve({ ok: true as const, data: range(1, 50), meta: { total: 78 } });
      }
      secondPageAttempts += 1;
      if (secondPageAttempts === 1) {
        return Promise.resolve({
          ok: false as const,
          error: { code: 'request_failed', message: 'no', retryable: true },
        });
      }
      return Promise.resolve({ ok: true as const, data: range(51, 78), meta: { total: 78 } });
    });
    const services = {
      api: { getAlerts },
      session: {},
      names,
      sites: [],
      onOpenAccount: jest.fn(),
    };
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Alert 1')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));

    await waitFor(() =>
      expect(
        view.getByText('Could not load older alerts. The ones already here are still shown.'),
      ).toBeTruthy(),
    );
    // The queue itself is untouched - no error page over the top of the fifty
    // alerts that are still perfectly good.
    expect(view.getByText('Alert 1')).toBeTruthy();
    expect(view.queryByText('Could not load')).toBeNull();
    // And nothing claims those fifty went out of date, because they did not.
    expect(view.queryByText(/Showing saved information/)).toBeNull();

    // The way to try again is the control the owner already pressed, still on
    // screen, and it asks for the page that failed rather than the one after it.
    fireEvent.press(view.getByLabelText('Show older'));
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(3));
    expect(getAlerts.mock.calls.map((call) => call[2])).toEqual([1, 2, 2]);
    await waitFor(() =>
      expect(
        view.queryByText('Could not load older alerts. The ones already here are still shown.'),
      ).toBeNull(),
    );
    searchFor(view, 'Alert 78');
    expect(view.getByText('Alert 78')).toBeTruthy();
  });
});

describe('refreshing what is already loaded', () => {
  // AlertsNavigator's focus effect used to call `reload`, which collapses the
  // queue back to page one every time the owner opens an alert and comes
  // back - undoing every "Show older" press that got them there. `refresh` is
  // what the navigator calls instead: it must update every page already in
  // the cache in place, and never touch the page the owner is looking at.
  it('updates every loaded page in place without collapsing the queue back to page one', async () => {
    let pageOneCalls = 0;
    const getAlerts = jest.fn((_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) {
        pageOneCalls += 1;
        // Stands in for "the alert on page one was acknowledged behind this
        // screen" - a changed title proves the row was actually refetched,
        // without coupling this test to AlertCard's own status styling.
        const first = pageOneCalls === 1 ? row(1) : { ...row(1), title: 'Alert 1 (reviewed)' };
        return Promise.resolve({
          ok: true as const,
          data: [first, ...range(2, 50)],
          meta: { total: 78 },
        });
      }
      return Promise.resolve({ ok: true as const, data: range(51, 78), meta: { total: 78 } });
    });
    const services = {
      api: { getAlerts },
      session: {},
      names,
      sites: [],
      onOpenAccount: jest.fn(),
    };
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Alert 1')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));
    await waitFor(() => {
      if (view.queryByLabelText('Show older') !== null) throw new Error('still offered');
    });
    searchFor(view, 'Alert 78');
    expect(view.getByText('Alert 78')).toBeTruthy();
    searchFor(view, '');

    getAlerts.mockClear();
    fireEvent.press(view.getByLabelText('refresh loaded pages'));

    // Both pages get asked for again, not only the one on screen - an alert
    // acknowledged on page one must reach the queue even while the owner is
    // reading page two's rows.
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(2));
    expect(getAlerts.mock.calls.map((call) => call[2]).sort()).toEqual([1, 2]);
    await waitFor(() => expect(view.getByText('Alert 1 (reviewed)')).toBeTruthy());

    // And the refresh never collapsed the queue: "Show older" does not come
    // back, and page two's oldest alert is still reachable without pressing
    // it again.
    expect(view.queryByLabelText('Show older')).toBeNull();
    searchFor(view, 'Alert 78');
    expect(view.getByText('Alert 78')).toBeTruthy();
  });

  // Two different things can go wrong here and they must not be told to the
  // owner in the same words. Coming back from an alert refetches the page they
  // are standing on - page two included - and that is a refresh, not a request
  // for anything older. Told apart by the page number alone, it announced
  // "could not load older alerts" to an owner who had pressed nothing, and said
  // nothing at all about the thing that was true: these rows may be behind.
  it('says the rows may be out of date, not that older ones are missing, when the refresh fails', async () => {
    let pageTwoCalls = 0;
    const getAlerts = jest.fn((_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) {
        return Promise.resolve({ ok: true as const, data: range(1, 50), meta: { total: 78 } });
      }
      pageTwoCalls += 1;
      if (pageTwoCalls === 1) {
        return Promise.resolve({ ok: true as const, data: range(51, 78), meta: { total: 78 } });
      }
      return Promise.resolve({
        ok: false as const,
        error: { code: 'request_failed', message: 'no', retryable: true },
      });
    });
    const view = wrap({
      api: { getAlerts },
      session: {},
      names,
      sites: [],
      onOpenAccount: jest.fn(),
    });

    await waitFor(() => expect(view.getByText('Alert 1')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));
    await waitFor(() => {
      if (view.queryByLabelText('Show older') !== null) throw new Error('still offered');
    });

    fireEvent.press(view.getByLabelText('refresh loaded pages'));

    await waitFor(() => expect(view.getByText(/Showing saved information/)).toBeTruthy());
    // Nothing was asked for and nothing older is missing, so the queue must not
    // claim either.
    expect(
      view.queryByText('Could not load older alerts. The ones already here are still shown.'),
    ).toBeNull();
    // The queue itself is untouched.
    expect(view.getByText('Alert 1')).toBeTruthy();
  });

  // The pages the owner is not standing on are refetched outside the shared
  // resource hook, so a failure there had nowhere to land: an alert
  // acknowledged on page one kept reading "New" and the queue looked healthy.
  it('admits the queue may be behind when a page refreshed in the background fails', async () => {
    let pageOneCalls = 0;
    const getAlerts = jest.fn((_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) {
        pageOneCalls += 1;
        if (pageOneCalls > 1) {
          return Promise.resolve({
            ok: false as const,
            error: { code: 'request_failed', message: 'no', retryable: true },
          });
        }
        return Promise.resolve({ ok: true as const, data: range(1, 50), meta: { total: 78 } });
      }
      return Promise.resolve({ ok: true as const, data: range(51, 78), meta: { total: 78 } });
    });
    const view = wrap({
      api: { getAlerts },
      session: {},
      names,
      sites: [],
      onOpenAccount: jest.fn(),
    });

    await waitFor(() => expect(view.getByText('Alert 1')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));
    await waitFor(() => {
      if (view.queryByLabelText('Show older') !== null) throw new Error('still offered');
    });

    fireEvent.press(view.getByLabelText('refresh loaded pages'));

    // Page two came back perfectly well; page one did not, and that is enough
    // for the queue to stop presenting itself as current.
    await waitFor(() => expect(view.getByText(/Showing saved information/)).toBeTruthy());
    expect(view.getByText('Alert 1')).toBeTruthy();
  });
});
