import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { AlertsScreen, type AlertsScreenProps } from '../../src/native/screens/AlertsScreen';

function props(overrides: Partial<AlertsScreenProps> = {}): AlertsScreenProps {
  return {
    embedded: true,
    scopeLabel: 'Authorized site',
    counts: [],
    totalCount: 1,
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
    categoryOptions: [],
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

describe('Alert card accessibility hierarchy', () => {
  it('keeps acknowledge and open-detail controls as independent siblings', () => {
    const onAlertPress = jest.fn();
    const onAlertAction = jest.fn();
    const result = render(<AlertsScreen {...props({ onAlertPress, onAlertAction })} />);
    const action = result.getByLabelText('Acknowledge for Restricted entry');

    let ancestor = action.parent;
    while (ancestor) {
      expect(ancestor.props.accessibilityLabel).not.toBe(
        'Open Restricted entry, critical severity, Open, at Main gate',
      );
      ancestor = ancestor.parent;
    }

    fireEvent.press(action);
    expect(onAlertAction).toHaveBeenCalledTimes(1);
    expect(onAlertPress).not.toHaveBeenCalled();
    fireEvent.press(
      result.getByLabelText('Open Restricted entry, critical severity, Open, at Main gate'),
    );
    expect(onAlertPress).toHaveBeenCalledTimes(1);
  });
});
