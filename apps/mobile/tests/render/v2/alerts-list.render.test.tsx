// apps/mobile/tests/render/v2/alerts-list.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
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

describe('v2 AlertsListScreen', () => {
  it('shows the severity summary with a bound count, and the alert row', () => {
    const view = wrap(
      <AlertsListScreen
        onOpenAlert={jest.fn()}
        onOpenFilter={jest.fn()}
        onRetry={jest.fn()}
        severityCounts={{ critical: 2, high: 5, medium: 1 }}
        state={readyState}
      />,
    );
    expect(view.getByText('Alerts')).toBeTruthy();
    expect(view.getByText('Operational & Suspicious · 2 critical now')).toBeTruthy();
    expect(view.getByText('Filter')).toBeTruthy();
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('never invents a severity count: unknown renders a dash, not zero', () => {
    const view = wrap(
      <AlertsListScreen
        onOpenAlert={jest.fn()}
        onOpenFilter={jest.fn()}
        onRetry={jest.fn()}
        severityCounts={{ critical: null, high: null, medium: null }}
        state={readyState}
      />,
    );
    expect(view.getByText('Operational & Suspicious · — critical now')).toBeTruthy();
  });

  it('shows an honest empty state when there are no alerts, never a fabricated zero-alert card', () => {
    const emptyState: ResourceState<ProjectedAlert[]> = {
      status: 'empty',
      data: [],
      error: null,
      truncated: null,
    };
    const view = wrap(
      <AlertsListScreen
        onOpenAlert={jest.fn()}
        onOpenFilter={jest.fn()}
        onRetry={jest.fn()}
        severityCounts={{ critical: 0, high: 0, medium: 0 }}
        state={emptyState}
      />,
    );
    expect(view.getByText('No alerts right now')).toBeTruthy();
  });

  it('never presents a capped page as a total: shows the truncation banner', () => {
    const partialState: ResourceState<ProjectedAlert[]> = {
      status: 'partial',
      data: [alert],
      error: null,
      truncated: { shown: 1 },
    };
    const view = wrap(
      <AlertsListScreen
        onOpenAlert={jest.fn()}
        onOpenFilter={jest.fn()}
        onRetry={jest.fn()}
        severityCounts={{ critical: 1, high: 0, medium: 0 }}
        state={partialState}
      />,
    );
    expect(view.getByText('Showing 1 · more not loaded')).toBeTruthy();
  });
});
