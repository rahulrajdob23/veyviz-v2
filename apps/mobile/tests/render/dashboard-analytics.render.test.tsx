import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import {
  AnalyticsScreen,
  analyticsColumnCount,
  type AnalyticsScreenProps,
} from '../../src/native/screens/AnalyticsScreen';
import {
  DashboardScreen,
  type DashboardScreenProps,
} from '../../src/native/screens/DashboardScreen';

function dashboardFixture(overrides: Partial<DashboardScreenProps> = {}): DashboardScreenProps {
  return {
    embedded: true,
    scopeLabel: 'Authorized site',
    systemHealthLabel: 'OPTIMAL',
    lastSyncLabel: 'Now',
    criticalAlertCount: 0,
    metrics: [],
    feeds: [],
    feedCount: 0,
    incidents: [],
    plateHits: [],
    ...overrides,
  };
}

function analyticsFixture(overrides: Partial<AnalyticsScreenProps> = {}): AnalyticsScreenProps {
  return {
    scopeLabel: 'Authorized site',
    section: 'Overview',
    metrics: [
      {
        label: 'Alerts loaded',
        value: '3',
        detail: 'Current bounded result',
        tone: 'primary',
      },
      {
        label: 'Cameras loaded',
        value: '2',
        detail: 'Current site camera result',
        tone: 'success',
      },
      {
        label: 'LNPR visits loaded',
        value: '1',
        detail: 'Current bounded result',
        tone: 'primary',
      },
    ],
    alertCounts: { critical: 1, high: 1, medium: 1 },
    cameras: [
      { id: 'cam-2', label: 'Lobby Camera', alertCount: 1, online: true },
      { id: 'cam-1', label: 'Gate Camera', alertCount: 9, online: false },
    ],
    visits: [{ id: 'visit-1', plate: 'ABC-1234', status: 'Watchlist', timestamp: 'Now' }],
    availability: { alerts: true, cameras: true, visits: true },
    onBack: jest.fn(),
    onSectionChange: jest.fn(),
    onRetry: jest.fn(),
    onCameraPress: jest.fn(),
    onVisitPress: jest.fn(),
    ...overrides,
  };
}

describe('Dashboard repository analytics rail', () => {
  it('deep-links all five C01 cards to their exact C09-C13 intents', () => {
    const actions = {
      onAnalyticsOverview: jest.fn(),
      onAnalyticsAlerts: jest.fn(),
      onAnalyticsLnpr: jest.fn(),
      onAnalyticsCameras: jest.fn(),
      onAnalyticsOccupancy: jest.fn(),
    };
    const result = render(<DashboardScreen {...dashboardFixture(actions)} />);

    for (const [label, callback] of [
      ['Open overview analytics', actions.onAnalyticsOverview],
      ['Open alerts analytics', actions.onAnalyticsAlerts],
      ['Open lnpr analytics', actions.onAnalyticsLnpr],
      ['Open cameras analytics', actions.onAnalyticsCameras],
      ['Open occupancy analytics', actions.onAnalyticsOccupancy],
    ] as const) {
      fireEvent.press(result.getByLabelText(label));
      expect(callback).toHaveBeenCalledTimes(1);
    }
  });
});

describe('Analytics C09-C13 rendered behavior', () => {
  it('renders the dedicated overview composition, source shell, and adaptive columns', () => {
    const onTabPress = jest.fn();
    const onChangeScope = jest.fn();
    const result = render(
      <AnalyticsScreen {...analyticsFixture({ section: 'Overview', onTabPress, onChangeScope })} />,
    );

    expect(result.getByText('Global Scope')).toBeTruthy();
    fireEvent.press(result.getByLabelText('Change analytics scope from Authorized site'));
    expect(onChangeScope).toHaveBeenCalledTimes(1);
    fireEvent.press(result.getByLabelText('LNPR'));
    expect(onTabPress).toHaveBeenCalledWith('LNPR');
    expect(result.getByTestId('analytics.layout.overview')).toBeTruthy();
    expect(result.getByText('Total Alerts')).toBeTruthy();
    expect(result.getByText('Avg Response')).toBeTruthy();
    expect(result.getByText('Occupancy Peak')).toBeTruthy();
    expect(result.getByText('Alert Frequency')).toBeTruthy();
    expect(analyticsColumnCount(390, 1.5)).toBe(1);
    expect(analyticsColumnCount(768, 1.5)).toBe(2);
    expect(analyticsColumnCount(900, 1)).toBe(3);
  });

  it('never substitutes camera availability for occupancy', () => {
    const onRetry = jest.fn();
    const result = render(
      <AnalyticsScreen {...analyticsFixture({ section: 'Occupancy', onRetry })} />,
    );

    expect(result.getByTestId('analytics.layout.occupancy')).toBeTruthy();
    expect(result.getByText('Traffic Trend')).toBeTruthy();
    expect(result.getByText('Zone Breakdown')).toBeTruthy();
    expect(
      result.getByText(
        'Authoritative occupancy, capacity, dwell-time, zone, and peak metrics are unavailable. Camera online status is not occupancy and is never substituted here.',
      ),
    ).toBeTruthy();
    expect(result.queryByText('50%')).toBeNull();
    fireEvent.press(result.getAllByLabelText('Retry analytics data')[0]);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('uses distinct C10, C11 and C13 compositions without false rankings or totals', () => {
    const alerts = render(<AnalyticsScreen {...analyticsFixture({ section: 'Alerts' })} />);
    expect(alerts.getByTestId('analytics.layout.alerts')).toBeTruthy();
    expect(alerts.getByText('Alert Volume Trend')).toBeTruthy();
    expect(alerts.getByText('Category Breakdown')).toBeTruthy();
    expect(alerts.queryByText('Critical Device Health')).toBeNull();
    alerts.unmount();

    const cameras = render(<AnalyticsScreen {...analyticsFixture({ section: 'Cameras' })} />);
    expect(cameras.getByTestId('analytics.layout.cameras')).toBeTruthy();
    expect(cameras.getByText('Fleet Availability')).toBeTruthy();
    expect(cameras.getByText('Latency & Bitrate Trend')).toBeTruthy();
    expect(cameras.getByText('Critical Device Health')).toBeTruthy();
    expect(cameras.queryByText('Busiest cameras')).toBeNull();
    expect(cameras.getByText('Gate Camera')).toBeTruthy();
    cameras.unmount();

    const lnpr = render(<AnalyticsScreen {...analyticsFixture({ section: 'LNPR' })} />);
    expect(lnpr.getByTestId('analytics.layout.lnpr')).toBeTruthy();
    expect(lnpr.getByText('Volume by Hour')).toBeTruthy();
    expect(lnpr.getByText('Plate Category Breakdown')).toBeTruthy();
    expect(lnpr.getByText('Busiest Traffic Lanes')).toBeTruthy();
    expect(lnpr.getByText('Top Repeat Vehicles')).toBeTruthy();
    expect(lnpr.getByText('View Visit List (Pending)')).toBeTruthy();
  });

  it('keeps empty and owner-unavailable states actionable', () => {
    const onRetry = jest.fn();
    const result = render(
      <AnalyticsScreen
        {...analyticsFixture({
          section: 'Cameras',
          cameras: [],
          availability: { alerts: true, cameras: false, visits: true },
          onRetry,
        })}
      />,
    );

    expect(result.getByText('No critical devices in the loaded camera set.')).toBeTruthy();
    fireEvent.press(result.getAllByLabelText('Retry analytics data')[0]);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('Authoritative mobile analytics contract', () => {
  it('renders real owner metrics and partial state without list-derived fallbacks', () => {
    const result = render(
      <AnalyticsScreen
        {...analyticsFixture({
          section: 'Occupancy',
          analytics: {
            generatedAt: '2026-07-18T10:00:00.000Z',
            scope: {
              tenantId: 'tenant-a',
              siteId: 'site-1',
              cameraIds: ['camera-1'],
              window: '7d',
              from: '2026-07-11T10:00:00.000Z',
              to: '2026-07-18T10:00:00.000Z',
            },
            sections: {
              overview: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              alerts: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              cameras: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              occupancy: {
                status: 'partial',
                reason: 'owner_unavailable',
                metrics: [
                  { key: 'currentOccupancy', value: 27 },
                  { key: 'avgDwellMinutes', value: 18, unit: 'min' },
                ],
                points: [{ key: '10:00', values: { occupancy: 27 } }],
                buckets: [{ key: 'North lobby', value: 12, category: 'floor' }],
                cameras: [],
              },
              lpr: {
                status: 'unavailable',
                reason: 'disabled',
                metrics: [],
                points: [],
                buckets: [],
                cameras: [],
              },
            },
          },
          loadState: 'ready',
          window: '7d',
        })}
      />,
    );

    expect(result.getByText('Current Active')).toBeTruthy();
    expect(result.getByText('27')).toBeTruthy();
    expect(result.getByText('18 min')).toBeTruthy();
    expect(result.getByText('North lobby')).toBeTruthy();
    expect(result.queryByText('Alerts loaded')).toBeNull();
  });

  it('renders truthful unavailable and retry states from the owner response', () => {
    const onRetry = jest.fn();
    const result = render(
      <AnalyticsScreen
        {...analyticsFixture({
          section: 'LNPR',
          analytics: {
            generatedAt: '2026-07-18T10:00:00.000Z',
            scope: {
              tenantId: 'tenant-a',
              siteId: 'site-1',
              cameraIds: [],
              window: '24h',
              from: '2026-07-17T10:00:00.000Z',
              to: '2026-07-18T10:00:00.000Z',
            },
            sections: {
              overview: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              alerts: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              cameras: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              occupancy: { status: 'available', metrics: [], points: [], buckets: [], cameras: [] },
              lpr: {
                status: 'unavailable',
                reason: 'disabled',
                metrics: [],
                points: [],
                buckets: [],
                cameras: [],
              },
            },
          },
          loadState: 'ready',
          onRetry,
        })}
      />,
    );
    expect(
      result.getByText('This analytics capability is disabled for the current tenant.'),
    ).toBeTruthy();
    fireEvent.press(result.getAllByLabelText('Retry analytics data')[0]);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
