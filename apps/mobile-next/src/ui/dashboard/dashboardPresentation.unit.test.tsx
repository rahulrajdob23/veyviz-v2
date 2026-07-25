import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import type { MobileDashboardResponse } from '@veyviz/mobile-runtime';

jest.mock('../../features/live/LiveVideoSurface', () => ({
  LiveVideoSurface: () => null,
}));

import { DashboardErrorState, DashboardWorkspace } from './DashboardPresentation';

const generatedAt = '2026-07-22T08:00:00.000Z';
const freshness = { generatedAt, completeness: 'complete' as const };
const section = (total: number): MobileDashboardResponse['cameras'] => ({
  availability: total === 0 ? 'empty' : 'available',
  completeness: 'complete',
  total,
  returned: total,
  displayed: total,
  freshness,
});

const dashboard: MobileDashboardResponse = {
  contractVersion: 'mobile.v1.p0',
  generatedAt,
  scope: { tenantId: 'tenant-a', siteId: 'site-a' },
  cameras: section(12),
  alerts: section(4),
  recordings: section(7),
  onlineCameras: section(10),
  needsAttention: section(2),
  incidents: section(2),
};

describe('C01 Dashboard presentation', () => {
  it('renders authoritative totals, C01 sections, and exact action controls without fabricated rows', () => {
    render(
      <DashboardWorkspace
        data={dashboard}
        onOpenAnalytics={jest.fn()}
        onOpenAttentionCameras={jest.fn()}
        onOpenIncidents={jest.fn()}
        onOpenLivePreview={jest.fn()}
        onOpenNotifications={jest.fn()}
        onOpenOnlineCameras={jest.fn()}
        onOpenRecordings={jest.fn()}
        onOpenSettings={jest.fn()}
        siteLabel="Pukalakkatt Builders"
      />,
    );

    expect(screen.getByText('Pukalakkatt Builders')).toBeTruthy();
    const operationalTotals = screen.getByLabelText('Operational totals');
    expect(within(operationalTotals).getByText('Cameras')).toBeTruthy();
    expect(within(operationalTotals).getByText('12')).toBeTruthy();
    // A tile is a counter, so a known total is stated once. The second line is
    // reserved for explaining a total we do not have.
    expect(within(operationalTotals).queryByText('Showing 12 of 12')).toBeNull();
    expect(screen.getByText('Critical Now')).toBeTruthy();
    expect(screen.getByText('Active Feeds')).toBeTruthy();
    expect(screen.getByText('No eligible preview')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Analytics overview' })).toBeTruthy();
    expect(screen.queryByText('Perimeter Gate 4 Breach')).toBeNull();
  });

  it('renders a bounded, accessible retry state', () => {
    render(
      <DashboardErrorState message="Dashboard data could not be loaded." onRetry={jest.fn()} />,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry Dashboard' })).toBeTruthy();
  });
});
