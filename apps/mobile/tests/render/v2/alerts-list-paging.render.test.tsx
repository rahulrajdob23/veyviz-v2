// apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx
//
// The queue was pinned to page one, so this tenant's twenty-eight oldest alerts
// could not be reached by any gesture at all. These assert what the owner can
// now get to, not that a page number was incremented.
import React from 'react';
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
import { useAlerts } from '../../../src/redesign-v2/alerts/useAlerts';
import type { AlertChip } from '../../../src/redesign-v2/alerts/alertFilters';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const CHIPS: AlertChip[] = [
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
      getAlerts: jest.fn((_session: unknown, _siteId: unknown, page: number) =>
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

describe('the Alerts queue past the first page', () => {
  it('reaches the alerts beyond the first page, and shows the repeated row only once', async () => {
    const services = buildServices({ 1: range(1, 50), 2: range(50, 77) }, 78);
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Alert 50')).toBeTruthy());
    // The whole finding, stated as the owner sees it: the older alerts are not
    // on screen and nothing in the app can bring them there.
    expect(view.queryByText('Alert 77')).toBeNull();

    fireEvent.press(view.getByLabelText('Show older'));

    await waitFor(() => expect(view.getByText('Alert 77')).toBeTruthy());
    // The first page is still there - "Show older" adds to the queue, it does
    // not replace it.
    expect(view.getByText('Alert 1')).toBeTruthy();
    // The alert that appears on both pages appears once on screen.
    expect(view.getAllByText('Alert 50')).toHaveLength(1);
    // Nothing left to fetch, so nothing is offered.
    expect(view.queryByLabelText('Show older')).toBeNull();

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

    await waitFor(() => expect(view.getByText('Alert 50')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));

    await waitFor(() => expect(view.getByText('Alert 60')).toBeTruthy());
    // A short second page means the server ran out, so the offer is withdrawn.
    expect(view.queryByLabelText('Show older')).toBeNull();
  });
});
