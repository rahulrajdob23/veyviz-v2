import { cameraLiveStateLabel } from '../features/camera/cameraDetailPolicy';
import { dashboardTotalLabel } from '../features/dashboard/dashboardPolicy';
import {
  notificationDestination,
  validNotifications,
  type MobileNotification,
} from '../features/notifications/notificationPolicy';
import { pushPreferencesSupported } from '../features/settings/settingsPolicy';

const notification: MobileNotification = {
  id: 'notification-1',
  type: 'alert',
  tenantId: 'tenant-a',
  title: 'Security alert',
  message: 'Review this alert.',
  source: 'Alerts',
  resource: { resourceType: 'alert', resourceId: 'alert-1' },
  scope: { cameraId: null },
  category: 'security',
  severity: 'high',
  occurredAt: '2026-07-21T10:00:00.000Z',
  read: false,
};

describe('customer journey policy contracts', () => {
  it('keeps Dashboard totals authoritative', () => {
    expect(
      dashboardTotalLabel({
        availability: 'available',
        completeness: 'complete',
        total: 50,
        returned: 8,
        displayed: 5,
      }),
    ).toBe('50');
  });

  it('does not infer camera degradation from unavailable health inventory', () => {
    expect(
      cameraLiveStateLabel({
        registrationStatus: 'registered',
        agentConnection: 'online',
        sourceAvailability: 'available',
        currentPlayback: 'idle',
        healthAvailability: 'unavailable',
        storageHealth: 'unknown',
      }),
    ).toBe('Available');
  });

  it('rejects cross-tenant notifications and resolves only the owner target', () => {
    expect(validNotifications([notification], 'tenant-b')).toEqual([]);
    expect(
      notificationDestination(
        {
          notification,
          target: { resourceType: 'alert', resourceId: 'alert-1' },
        },
        'tenant-a',
      ),
    ).toEqual({ pathname: '/alert/[alertId]', params: { alertId: 'alert-1' } });
  });

  it('keeps push controls hidden without a provider-backed capability', () => {
    expect(pushPreferencesSupported({ criticalAlerts: true })).toBe(false);
  });
});
