import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

let mockWindowDimensions = {
  width: 360,
  height: 800,
  scale: 2,
  fontScale: 1,
};

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindowDimensions,
}));

jest.mock('../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: () => ({ status: 'idle' }),
}));

import { LivePreviewCard } from '../../src/native/components/LivePreviewCard';
import { OperationalFilterSheet } from '../../src/native/components/OperationalFilterSheet';
import { AuthScreen } from '../../src/native/screens/AuthScreen';
import {
  DashboardScreen,
  dashboardMetricsShouldWrap,
  type DashboardScreenProps,
} from '../../src/native/screens/DashboardScreen';
import { LnprScreen, type LnprScreenProps } from '../../src/native/screens/LnprScreen';
import { SiteSelectionScreen } from '../../src/native/screens/SiteSelectionScreen';

const dashboardProps: DashboardScreenProps = {
  embedded: true,
  scopeLabel: 'Authorized site',
  systemHealthLabel: 'OPTIMAL',
  lastSyncLabel: 'Now',
  criticalAlertCount: 0,
  metrics: [
    { label: 'Cameras online', value: '24' },
    { label: 'Open alerts', value: '3' },
    { label: 'Vehicles today', value: '125' },
  ],
  feeds: [],
  feedCount: 0,
  incidents: [],
  plateHits: [],
  onViewAllFeeds: jest.fn(),
};

function lnprProps(overrides: Partial<LnprScreenProps> = {}): LnprScreenProps {
  return {
    embedded: true,
    scopeLabel: 'Authorized site',
    totalDetectionsLabel: '12 results',
    totalCount: 12,
    visits: [
      {
        id: 'visit-1',
        plate: 'KL 07 AB 1234',
        disposition: 'watchlist',
        statusLabel: 'Watchlist hit',
        cameraLabel: 'Main gate',
        matchLabel: 'Security watchlist',
        vehicleLabel: 'White sedan',
        entryTime: 'Now',
      },
    ],
    searchValue: '',
    resultState: 'ready',
    selectedDisposition: 'all',
    order: 'occurredAt_desc',
    onSearchChange: jest.fn(),
    onDispositionChange: jest.fn(),
    onOrderChange: jest.fn(),
    onRefresh: jest.fn(),
    ...overrides,
  };
}

describe('Galaxy F22 responsive and accessibility P1 repairs', () => {
  beforeEach(() => {
    mockWindowDimensions = { width: 360, height: 800, scale: 2, fontScale: 1 };
  });

  it('keeps the C01 three-metric row at 360dp and wraps it for large text', () => {
    expect(dashboardMetricsShouldWrap(360, 1, 3)).toBe(false);
    expect(dashboardMetricsShouldWrap(390, 1.3, 3)).toBe(true);

    const result = render(<DashboardScreen {...dashboardProps} />);
    expect(
      StyleSheet.flatten(result.getByTestId('dashboard.metrics').props.style).flexWrap,
    ).toBeUndefined();

    mockWindowDimensions = { width: 360, height: 800, scale: 2, fontScale: 2 };
    result.rerender(<DashboardScreen {...dashboardProps} />);
    expect(StyleSheet.flatten(result.getByTestId('dashboard.metrics').props.style)).toMatchObject({
      flexWrap: 'wrap',
    });
  });

  it('renders the supplied B04 alert-filter structure instead of the generic chip sheet', () => {
    const result = render(
      <OperationalFilterSheet
        onClose={jest.fn()}
        sections={[
          {
            key: 'severity',
            label: 'Severity',
            options: [
              { key: 'all', label: 'All alerts' },
              { key: 'critical', label: 'Critical' },
              { key: 'high', label: 'High' },
              { key: 'medium', label: 'Medium' },
            ],
          },
          {
            key: 'status',
            label: 'Status',
            options: [
              { key: 'all', label: 'Any status' },
              { key: 'active', label: 'Active' },
              { key: 'acknowledged', label: 'Acknowledged' },
              { key: 'resolved', label: 'Resolved' },
            ],
          },
          {
            key: 'camera',
            label: 'Camera source',
            options: [{ key: 'all', label: 'All cameras' }],
          },
        ]}
        title="Filter"
        variant="alert"
        visible
      />,
    );
    expect(result.getByText('Filter')).toBeTruthy();
    expect(result.getByText('Critical')).toBeTruthy();
    expect(result.getByText('Active')).toBeTruthy();
    expect(result.getByPlaceholderText('Search cameras...')).toBeTruthy();
    expect(result.getByText('Reset')).toBeTruthy();
    expect(result.getByText('Apply Filters')).toBeTruthy();
    expect(result.queryByText('All alerts')).toBeNull();
  });

  it('keeps header, legal, and view-all controls at least 44dp', () => {
    const auth = render(
      <AuthScreen
        operatorId="operator@example.invalid"
        authorizationKey="test-only-password"
        onOperatorIdChange={jest.fn()}
        onAuthorizationKeyChange={jest.fn()}
        onSignIn={jest.fn()}
        onPrivacy={jest.fn()}
        onTerms={jest.fn()}
      />,
    );
    expect(auth.getByPlaceholderText('OP-XXXX-XXXX')).toBeTruthy();
    expect(auth.getByPlaceholderText('••••••••••••').props.secureTextEntry).toBe(true);
    expect(auth.getByText('System Status: ')).toBeTruthy();
    expect(auth.getByText('Optimal')).toBeTruthy();
    expect(
      auth.getByText('© 2024 Veyviz Intelligence Systems. All rights reserved.'),
    ).toBeTruthy();
    expect(
      StyleSheet.flatten(auth.getByLabelText('Terms of Service').props.style).minHeight,
    ).toBeGreaterThanOrEqual(44);
    expect(
      StyleSheet.flatten(auth.getByLabelText('Privacy Policy').props.style).minHeight,
    ).toBeGreaterThanOrEqual(44);
    auth.unmount();

    const site = render(
      <SiteSelectionScreen
        northCampusExpanded
        onBack={jest.fn()}
        onEnterDashboard={jest.fn()}
        onHelp={jest.fn()}
        onNorthCampusExpandedChange={jest.fn()}
        onSearchQueryChange={jest.fn()}
        onSelectSite={jest.fn()}
        onTenantExpandedChange={jest.fn()}
        onWestRimExpandedChange={jest.fn()}
        searchQuery=""
        selectedSiteId={null}
        tenantExpanded
        westRimExpanded
      />,
    );
    expect(StyleSheet.flatten(site.getByLabelText('Go back').props.style)).toMatchObject({
      minHeight: 44,
      minWidth: 44,
    });
    expect(StyleSheet.flatten(site.getByLabelText('Help').props.style)).toMatchObject({
      minHeight: 44,
      minWidth: 44,
    });
    site.unmount();

    const dashboard = render(<DashboardScreen {...dashboardProps} />);
    expect(
      StyleSheet.flatten(dashboard.getByLabelText('View all live feeds').props.style).minHeight,
    ).toBeGreaterThanOrEqual(44);
  });

  it('labels LNPR list actions as navigation and never claims a mutation', () => {
    const onPrimaryAction = jest.fn();
    const result = render(<LnprScreen {...lnprProps({ onPrimaryAction })} />);
    fireEvent.press(result.getByLabelText('Open details for KL 07 AB 1234'));
    expect(onPrimaryAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'visit-1' }));
    expect(result.getByText('OPEN DETAILS')).toBeTruthy();
    expect(result.queryByText('ACKNOWLEDGE ALERT')).toBeNull();
    expect(result.queryByText('ESCALATE')).toBeNull();
  });

  it('keeps Live retry outside the camera navigation accessibility element', () => {
    const onOpen = jest.fn();
    const onRetry = jest.fn();
    const result = render(
      <LivePreviewCard
        activePreview
        camera={{
          agentId: 'agent-1',
          cameraId: 'cam-1',
          id: 'resource-1',
          label: 'Gate camera',
          status: 'offline',
        }}
        onOpen={onOpen}
        onRetry={onRetry}
      />,
    );
    const retry = result.getByLabelText('Retry camera status');
    let ancestor = retry.parent;
    while (ancestor) {
      expect(String(ancestor.props.accessibilityLabel ?? '')).not.toContain('Gate camera');
      ancestor = ancestor.parent;
    }
    fireEvent.press(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows slow Live guidance at five seconds while connection recovery continues', () => {
    jest.useFakeTimers();
    const pending = new Promise<never>(() => undefined);
    const result = render(
      <LivePreviewCard
        activePreview
        camera={{
          agentId: 'agent-1',
          cameraId: 'cam-1',
          id: 'resource-1',
          label: 'Gate camera',
          status: 'live',
        }}
        onStartStreamPreview={() => pending}
      />,
    );
    expect(
      result.queryByText('Live is taking longer than expected. We will keep trying.'),
    ).toBeNull();
    act(() => jest.advanceTimersByTime(5_000));
    expect(
      result.getByText('Live is taking longer than expected. We will keep trying.'),
    ).toBeTruthy();
    jest.useRealTimers();
  });
});
