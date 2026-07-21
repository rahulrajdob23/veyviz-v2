import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { AlertsScreen, type AlertsScreenProps } from '../../src/native/screens/AlertsScreen';

function fixture(overrides: Partial<AlertsScreenProps> = {}): AlertsScreenProps {
  return {
    embedded: true,
    scopeLabel: 'Authorized site',
    counts: [
      { severity: 'critical', label: 'Critical', count: 4 },
      { severity: 'high', label: 'High', count: 3 },
      { severity: 'medium', label: 'Medium', count: 2 },
    ],
    totalCount: 9,
    lastSyncLabel: 'Now',
    alerts: [
      {
        id: 'alert-1',
        title: 'Restricted entry',
        location: 'Main gate',
        timestamp: 'Now',
        severity: 'critical',
        statusLabel: 'Open',
        actionLabel: 'Acknowledge',
      },
    ],
    resultState: 'ready',
    searchValue: '',
    statusValue: 'all',
    categoryValue: 'all',
    categoryOptions: [{ key: 'security', label: 'Security', count: 9 }],
    timeRange: 'today',
    order: 'occurredAt_desc',
    onSearchChange: jest.fn(),
    onStatusChange: jest.fn(),
    onCategoryChange: jest.fn(),
    onTimeRangeChange: jest.fn(),
    onOrderChange: jest.fn(),
    onRefresh: jest.fn(),
    ...overrides,
  };
}

describe('AlertsScreen authoritative query surface', () => {
  it('renders complete aggregate totals separately from loaded rows', () => {
    const result = render(<AlertsScreen {...fixture()} />);

    expect(result.getByText('1 of 9 results loaded')).toBeTruthy();
    expect(result.getByText('4')).toBeTruthy();
    expect(result.getByText('Restricted entry')).toBeTruthy();
    expect(result.getByLabelText('Restricted entry has no still evidence')).toBeTruthy();
    expect(result.getByText('ALERT RESULTS')).toBeTruthy();
  });

  it('keeps query filtering in the shared filter sheet while routing queue ordering', () => {
    const props = fixture();
    const result = render(<AlertsScreen {...props} />);

    expect(result.queryByLabelText('Search alerts')).toBeNull();
    expect(result.queryByLabelText('Acknowledged')).toBeNull();
    expect(result.getByText('ALERT RESULTS')).toBeTruthy();
    fireEvent.press(result.getByLabelText('Sort oldest alerts first'));

    expect(props.onOrderChange).toHaveBeenCalledWith('occurredAt_asc');
  });
});
