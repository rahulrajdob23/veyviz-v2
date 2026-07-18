import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { NotificationsScreen } from '../../src/native/screens/NotificationsScreen';

const noop = () => undefined;
const reviewed = {
  category: 'routine' as const,
  id: 'notification-1',
  message: 'Already reviewed.',
  read: true,
  source: 'Lobby',
  target: 'alert' as const,
  targetId: 'alert-1',
  timestamp: 'Just now',
  title: 'Reviewed alert',
};

describe('NotificationsScreen rendered interactions', () => {
  it('offers owner-backed mark-all when unread rows may exist on later pages', () => {
    const onMarkAllRead = jest.fn();
    const result = render(
      React.createElement(NotificationsScreen, {
        hasMore: true,
        notifications: [reviewed],
        onBack: noop,
        onLoadMore: noop,
        onMarkAllRead,
        onNotificationPress: noop,
        scopeLabel: 'Test site',
        state: 'ready',
      }),
    );

    const markAll = result.getByTestId('notifications.mark-all');
    expect(result.getByText('Mark all as read')).toBeTruthy();
    expect(markAll.props.accessibilityState).toEqual({ disabled: false });
    fireEvent.press(markAll);
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
  });

  it('disables mark-all when the complete loaded inbox has no unread notifications', () => {
    const result = render(
      React.createElement(NotificationsScreen, {
        notifications: [reviewed],
        onBack: noop,
        onMarkAllRead: noop,
        onNotificationPress: noop,
        scopeLabel: 'Test site',
        state: 'ready',
      }),
    );

    expect(result.getByTestId('notifications.mark-all').props.accessibilityState).toEqual({
      disabled: true,
    });
  });

  it('renders report-delivery lifecycle status and describes its intentional non-navigation tap', () => {
    const onNotificationPress = jest.fn();
    const report = {
      ...reviewed,
      category: 'report' as const,
      id: 'notification-report-failed',
      message: 'The provider handoff failed. The report remains in your requester-scoped history.',
      read: false,
      source: 'Reports',
      target: 'report-delivery' as const,
      targetId: 'delivery-job-1',
      title: 'Report delivery failed',
    };
    const result = render(
      React.createElement(NotificationsScreen, {
        notifications: [report],
        onBack: noop,
        onMarkAllRead: noop,
        onNotificationPress,
        scopeLabel: 'Test site',
        state: 'ready',
      }),
    );

    expect(result.getByText('Report delivery')).toBeTruthy();
    expect(result.getByText('Report delivery failed')).toBeTruthy();
    const item = result.getByTestId('notifications.item.notification-report-failed');
    expect(item.props.accessibilityHint).toMatch(/current status is already shown here/i);
    fireEvent.press(item);
    expect(onNotificationPress).toHaveBeenCalledWith(report);
  });
});
