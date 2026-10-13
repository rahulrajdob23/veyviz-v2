// apps/mobile/tests/render/v2/alerts-list.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { FlatList, RefreshControl } from 'react-native';

import { fontFamily } from '../../../src/redesign-v2/design-system/tokens';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import type {
  AlertChip,
  AlertSeverityFilterKey,
} from '../../../src/redesign-v2/alerts/alertFilters';
import type { ProjectedAlert } from '../../../src/redesign-v2/alerts/alertProjection';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';

// TopBar's own ScopeSelector reads `sites`/`onOpenAccount` from ServicesContext
// and needs ScopeContext too - same minimal shape portfolio-home.render.test.tsx
// already uses for the same reason.
const services = { sites: [], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

// The rails the navigator builds from server facets. The leading `key: null`
// chip is "All" and is deliberately excluded from the subtitle sentence - it is
// a control, not a category this tenant has.
const categoryChips: AlertChip[] = [
  { key: null, label: 'All', count: null, selected: true, tone: 'neutral' },
  { key: 'operational', label: 'Operational', count: 3, selected: false, tone: 'primary' },
  { key: 'suspicious', label: 'Suspicious', count: 2, selected: false, tone: 'warning' },
];

const severityChips: AlertChip<AlertSeverityFilterKey>[] = [
  { key: null, label: 'All', count: null, selected: true, tone: 'neutral' },
  { key: 'critical', label: 'Critical', count: 2, selected: false, tone: 'danger' },
  { key: 'high', label: 'High', count: 5, selected: false, tone: 'danger' },
  { key: 'medium', label: 'Medium', count: 1, selected: false, tone: 'warning' },
];

const alert: ProjectedAlert = {
  id: 'alert-1',
  title: 'Perimeter breach',
  severity: 'critical',
  status: 'open',
  isWatchlistMatch: false,
  watchlistPersonName: null,
  cameraName: 'Main Gate',
  location: 'HQ · Entrance',
  occurredAt: null,
  acknowledgedAt: null,
  hasPreview: false,
  hasClip: false,
};

const readyState: ResourceState<ProjectedAlert[]> = {
  status: 'ready',
  data: [alert],
  error: null,
  truncated: null,
};

// Every prop the screen needs, so each test states only what it is actually
// about. A test that re-declares all ten props hides which one it is exercising.
const baseProps = {
  categoryChips,
  severityChips,
  criticalCount: 2 as number | null,
  filterActive: false,
  onOpenAlert: jest.fn(),
  onOpenFilter: jest.fn(),
  onRetry: jest.fn(),
  onSelectCategory: jest.fn(),
  onSelectSeverity: jest.fn(),
  state: readyState,
};

describe('v2 AlertsListScreen', () => {
  it('shows the severity summary with a bound count, and the alert row', () => {
    const view = wrap(<AlertsListScreen {...baseProps} />);
    expect(view.getByText('Alerts')).toBeTruthy();
    expect(view.getByText('Operational & Suspicious · 2 critical now')).toBeTruthy();
    // The design's Filter is a header pill carrying an icon, not a text button,
    // so it is addressed by the accessible name every icon control must have.
    expect(view.getByLabelText('Filter')).toBeTruthy();
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('never invents a severity count: unknown renders a dash, not zero', () => {
    const view = wrap(<AlertsListScreen {...baseProps} criticalCount={null} />);
    expect(view.getByText('Operational & Suspicious · — critical now')).toBeTruthy();
  });

  it('names only the categories the server actually returned', () => {
    // With no category facets the sentence must degrade to the count alone
    // rather than naming a taxonomy this tenant may not have.
    const view = wrap(
      <AlertsListScreen
        {...baseProps}
        categoryChips={[{ key: null, label: 'All', count: null, selected: true, tone: 'neutral' }]}
      />,
    );
    expect(view.getByText('2 critical now')).toBeTruthy();
    expect(view.queryByText(/Operational/)).toBeNull();
  });

  it('puts the live severity counts inside the chips, so the rail is the summary', () => {
    const view = wrap(<AlertsListScreen {...baseProps} />);
    // The counts, not the labels: "Critical" also appears as the card's own
    // severity, so the numbers are what prove the rail carries the summary.
    expect(view.getByText('High')).toBeTruthy();
    expect(view.getByText('5')).toBeTruthy();
    expect(view.getByText('1')).toBeTruthy();
  });

  it('marks the Filter control when a place filter is hiding sites', () => {
    // The dot exists so an empty list can never be misread as "nothing
    // happened" while a site chosen in a dismissed sheet is silently excluded.
    const view = wrap(<AlertsListScreen {...baseProps} filterActive />);
    expect(view.getByLabelText('Filter · narrowed')).toBeTruthy();
  });

  it('shows an honest empty state when there are no alerts, never a fabricated zero-alert card', () => {
    const emptyState: ResourceState<ProjectedAlert[]> = {
      status: 'empty',
      data: [],
      error: null,
      truncated: null,
    };
    const view = wrap(<AlertsListScreen {...baseProps} criticalCount={0} state={emptyState} />);
    expect(view.getByText('No alerts right now')).toBeTruthy();
  });

  it('narrows the loaded page by title, camera name or location, never by id', () => {
    const view = wrap(<AlertsListScreen {...baseProps} />);
    const search = view.getByLabelText('Search alerts');

    fireEvent.changeText(search, 'main gate');
    expect(view.getByText('Perimeter breach')).toBeTruthy();

    // Never matches on the identifier - typing the row's own id must read as
    // "not found in what's loaded", not as a hit.
    fireEvent.changeText(search, 'alert-1');
    expect(view.queryByText('Perimeter breach')).toBeNull();
    expect(view.getByText('No loaded alerts match "alert-1".')).toBeTruthy();

    // The truncation banner still describes what the server actually sent -
    // a search over the 50 rows already loaded is never presented as a search
    // over the whole estate.
    fireEvent.changeText(search, '');
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('never presents a capped page as a total: shows the truncation banner', () => {
    const partialState: ResourceState<ProjectedAlert[]> = {
      status: 'partial',
      data: [alert],
      error: null,
      truncated: { shown: 1 },
    };
    const view = wrap(<AlertsListScreen {...baseProps} criticalCount={1} state={partialState} />);
    expect(view.getByText('Showing 1 · more not loaded')).toBeTruthy();
  });

  it('opens with a queue of 78 without building all 78 cards', () => {
    // This tenant really has 78 alerts. Every one of those cards used to be
    // built before the tab would draw anything, which is the freeze on open and
    // the judder on the first flick. Only the cards near the top are built now -
    // the rest are still in the queue and arrive as the owner scrolls, which is
    // what the search below proves.
    const many: ProjectedAlert[] = Array.from({ length: 78 }, (_, index) => ({
      ...alert,
      id: `alert-${index + 1}`,
      title: `Alert ${index + 1}`,
    }));
    const view = wrap(
      <AlertsListScreen
        {...baseProps}
        state={{ status: 'ready', data: many, error: null, truncated: null }}
      />,
    );

    expect(view.getByText('Alert 1')).toBeTruthy();
    expect(view.queryByText('Alert 78')).toBeNull();

    // Not missing - loaded, and reachable. Searching narrows the loaded queue,
    // so the oldest alert reads back as itself rather than as "no match".
    fireEvent.changeText(view.getByLabelText('Search alerts'), 'Alert 78');
    expect(view.getByText('Alert 78')).toBeTruthy();
  });

  it('lets a tap on an alert land while the keyboard is up', () => {
    // jest cannot raise a soft keyboard, so the two settings that decide what a
    // tap does while it is up are read off the list itself. Without
    // "handled", the first tap after typing a search was swallowed closing the
    // keyboard and the alert did not open until it was tapped a second time.
    const view = wrap(<AlertsListScreen {...baseProps} />);
    const list = view.UNSAFE_getByType(FlatList);
    expect(list.props.keyboardShouldPersistTaps).toBe('handled');
    // And dragging the list puts the keyboard away, so it stops covering the
    // results the owner is scrolling through.
    expect(list.props.keyboardDismissMode).toBe('on-drag');
  });

  it('sets the tab summary line in the same typeface as the rest of the screen', () => {
    // It is the first sentence the owner reads on this tab and it was the only
    // line on the header falling back to the system font.
    const view = wrap(<AlertsListScreen {...baseProps} />);
    const summary = view.getByText('Operational & Suspicious · 2 critical now');
    expect(summary.props.style.fontFamily).toBe(fontFamily.medium);
  });

  it('separates "try again" from pulling to refresh, so older pages are not thrown away', () => {
    // Pulling down goes back to the newest page on purpose. "Try again" must
    // not: it re-asks for the page that failed, or every older page the owner
    // pressed "Show older" to reach is lost along with their place in the list.
    const onRetry = jest.fn();
    const onRefresh = jest.fn();
    const errorState: ResourceState<ProjectedAlert[]> = {
      status: 'error',
      data: null,
      error: { code: 'request_failed', message: 'nope', retryable: true },
      truncated: null,
    };
    const view = wrap(
      <AlertsListScreen
        {...baseProps}
        onRefresh={onRefresh}
        onRetry={onRetry}
        state={errorState}
      />,
    );

    fireEvent.press(view.getByLabelText('Try again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRefresh).not.toHaveBeenCalled();

    view.UNSAFE_getByType(RefreshControl).props.onRefresh();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('still refreshes on a pull when the caller only has one way to reload', () => {
    const onRetry = jest.fn();
    const view = wrap(<AlertsListScreen {...baseProps} onRetry={onRetry} />);
    view.UNSAFE_getByType(RefreshControl).props.onRefresh();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
