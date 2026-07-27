// apps/mobile/tests/render/v2/insights-home.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { InsightsHomeScreen } from '../../../src/redesign-v2/insights/InsightsHomeScreen';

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
    overview: {
      status: 'available' as const,
      metrics: [{ key: 'totalVisitors', value: 14 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    alerts: {
      status: 'available' as const,
      metrics: [{ key: 'total', value: 3 }],
      points: [],
      buckets: [{ key: 'critical', value: 2, category: 'severity' }],
      cameras: [],
    },
    cameras: {
      status: 'available' as const,
      metrics: [],
      points: [],
      buckets: [],
      cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' as const }],
    },
    occupancy: {
      status: 'partial' as const,
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    lpr: {
      status: 'available' as const,
      metrics: [{ key: 'totalReads', value: 312 }],
      points: [],
      buckets: [],
      cameras: [],
    },
  },
};

describe('InsightsHomeScreen', () => {
  it('asks for a site when insights are not scoped to one', () => {
    const view = wrap(
      <InsightsHomeScreen
        siteId={null}
        state={{ status: 'ready', data: response, error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Choose a site to see insights')).toBeTruthy();
    expect(view.getByText(/site selector/i)).toBeTruthy();
  });

  it("renders the sections the server reported, with the design's panel titles", () => {
    const view = wrap(
      <InsightsHomeScreen
        siteId="site-1"
        state={{ status: 'ready', data: response, error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Alerts trend')).toBeTruthy();
    expect(view.getByText('Camera availability')).toBeTruthy();
    // Verbatim from the design copy (F1 Insights / plates).
    expect(view.getByText('Number plates')).toBeTruthy();
    expect(view.getByText('7 days')).toBeTruthy();
    expect(view.getByText('312')).toBeTruthy();
  });

  it('flags a partial section as incomplete rather than hiding it', () => {
    const view = wrap(
      <InsightsHomeScreen
        siteId="site-1"
        state={{ status: 'ready', data: response, error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Occupancy')).toBeTruthy();
    expect(view.getByText('Partial')).toBeTruthy();
    expect(view.getByText('Some of this could not be loaded.')).toBeTruthy();
  });

  it('drops a disabled section from the layout entirely, never as an empty card', () => {
    const withoutLpr = {
      ...response,
      sections: {
        ...response.sections,
        lpr: {
          status: 'unavailable' as const,
          reason: 'disabled',
          metrics: [],
          points: [],
          buckets: [],
          cameras: [],
        },
      },
    };
    const view = wrap(
      <InsightsHomeScreen
        siteId="site-1"
        state={{ status: 'ready', data: withoutLpr, error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText('Number plates')).toBeNull();
  });

  it("shows the two panels the design documents as planned, in the design's own words", () => {
    const view = wrap(
      <InsightsHomeScreen
        siteId="site-1"
        state={{ status: 'ready', data: response, error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('People watchlist analytics')).toBeTruthy();
    expect(view.getByText('Business & region comparison')).toBeTruthy();
    expect(view.getAllByText('Planned').length).toBeGreaterThanOrEqual(2);
    expect(view.getByText(/matches currently surface inside Alerts/)).toBeTruthy();
    expect(view.getByText(/the phone must not compute portfolio truth locally/)).toBeTruthy();
  });

  it('tells the user it is offline rather than showing an empty dashboard', () => {
    const view = wrap(
      <InsightsHomeScreen
        siteId="site-1"
        state={{ status: 'offline', data: null, error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
  });
});
