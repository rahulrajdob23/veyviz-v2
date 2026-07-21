import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

let mockWindowDimensions = {
  width: 390,
  height: 844,
  scale: 1,
  fontScale: 1,
};

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindowDimensions,
}));

import { SettingsScreen, type SettingsScreenProps } from '../../src/native/screens/SettingsScreen';

function fixture(overrides: Partial<SettingsScreenProps> = {}): SettingsScreenProps {
  return {
    tenantLabel: 'Full Screen Cinemas',
    principalType: 'user',
    roles: ['tenant-admin'],
    permissionCount: 12,
    siteLabel: 'Main site',
    deviceLabel: 'Galaxy device',
    preferences: {
      criticalAlerts: true,
      systemUpdates: true,
      lnprHits: true,
      defaultCameraQuality: 'sd',
      autoStartLive: false,
      backgroundPush: false,
    },
    pushAvailable: false,
    section: 'home',
    onSectionChange: jest.fn(),
    onBack: jest.fn(),
    onUpdatePreferences: jest.fn(),
    onClearCache: jest.fn(),
    onSignOutOthers: jest.fn(),
    onSignOut: jest.fn(),
    onSignOutAll: jest.fn(),
    onPrivacy: jest.fn(),
    ...overrides,
  };
}

describe('SettingsScreen destructive confirmations', () => {
  it('does not sign out until the explicit destructive confirmation', () => {
    const onSignOut = jest.fn();
    const result = render(<SettingsScreen {...fixture({ onSignOut })} />);
    fireEvent.press(result.getByLabelText('Sign out of this device'));
    expect(onSignOut).not.toHaveBeenCalled();
    expect(result.getByText('Sign out of this device?')).toBeTruthy();
    fireEvent.press(result.getByTestId('confirmation-dialog.cancel'));
    expect(onSignOut).not.toHaveBeenCalled();
    fireEvent.press(result.getByLabelText('Sign out of this device'));
    fireEvent.press(result.getByTestId('confirmation-dialog.confirm'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('shows site access only when a working change-site callback exists', () => {
    const without = render(<SettingsScreen {...fixture()} />);
    expect(without.queryByText('Site access')).toBeNull();
    without.unmount();
    const onChangeSite = jest.fn();
    const withAction = render(<SettingsScreen {...fixture({ onChangeSite })} />);
    fireEvent.press(withAction.getByText('Site access'));
    expect(onChangeSite).toHaveBeenCalledTimes(1);
  });
});

describe('SettingsScreen capability truth and responsive behavior', () => {
  beforeEach(() => {
    mockWindowDimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
  });

  it('hides inert notification and live preference controls until explicitly available', () => {
    const notifications = render(<SettingsScreen {...fixture({ section: 'notifications' })} />);
    expect(notifications.queryByLabelText('Critical alerts')).toBeNull();
    expect(
      notifications.getByText(
        'Notification category controls are unavailable. In-app notification history remains complete and is not hidden by a device-only preference.',
      ),
    ).toBeTruthy();
    expect(notifications.getByText(/unavailable in this build/i)).toBeTruthy();
    expect(notifications.queryByText(/FCM|APNs|server device registration/i)).toBeNull();
    notifications.unmount();

    const camera = render(<SettingsScreen {...fixture({ section: 'camera' })} />);
    expect(camera.queryByLabelText('Auto-play visible live previews')).toBeNull();
    expect(
      camera.getByText(
        'Live preview preferences are unavailable. Veyviz uses bounded adaptive SD playback for visible camera cards.',
      ),
    ).toBeTruthy();
  });

  it('exposes a whole-row 44dp switch only when the corresponding capability is backed', () => {
    const onUpdatePreferences = jest.fn();
    const result = render(
      <SettingsScreen
        {...fixture({
          section: 'notifications',
          notificationCategoryControlsAvailable: true,
          onUpdatePreferences,
        })}
      />,
    );
    fireEvent.press(result.getByLabelText('Critical events'));
    expect(onUpdatePreferences).toHaveBeenCalledWith(
      expect.objectContaining({ criticalAlerts: false }),
    );
    expect(result.getByLabelText('Critical events').props.accessibilityRole).toBe('switch');
    expect(result.getByLabelText('Critical events').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
  });

  it('uses repository-native privacy and truthful unavailable help states', () => {
    const onPrivacy = jest.fn();
    const privacy = render(<SettingsScreen {...fixture({ section: 'privacy', onPrivacy })} />);
    expect(privacy.getAllByText('Privacy & data').length).toBeGreaterThan(0);
    fireEvent.press(privacy.getByLabelText('Open current privacy policy'));
    expect(onPrivacy).toHaveBeenCalledTimes(1);
    privacy.unmount();

    const help = render(
      <SettingsScreen
        {...fixture({
          section: 'help',
          tenantLabel: 'A very long workspace label that must remain readable',
          appVersionLabel: '1.0.0 (100)',
        })}
      />,
    );
    expect(help.getByText('1.0.0 (100)')).toBeTruthy();
    expect(
      help.getByText(
        'Support contact and diagnostic upload are unavailable in this build. No device diagnostics are collected or uploaded from this screen.',
      ),
    ).toBeTruthy();
  });

  it('renders explicit session and security capability states without inventing data', () => {
    const unavailable = render(<SettingsScreen {...fixture({ section: 'sessions' })} />);
    expect(
      unavailable.getByText(
        'A detailed active-session list is unavailable. You can still securely sign out other sessions or all sessions.',
      ),
    ).toBeTruthy();
    unavailable.unmount();

    const sessions = render(
      <SettingsScreen
        {...fixture({
          section: 'sessions',
          sessions: [
            { id: 'current', label: 'This device', current: true },
            { id: 'other', label: 'Authorized tablet', detail: 'Active recently' },
          ],
        })}
      />,
    );
    expect(sessions.getByText('Authorized tablet')).toBeTruthy();
    expect(sessions.getByText('Active recently')).toBeTruthy();
    sessions.unmount();

    const security = render(
      <SettingsScreen
        {...fixture({
          section: 'security',
          securityCapabilities: {
            mfa: 'enabled',
            biometricUnlock: 'disabled',
            passwordManagement: true,
          },
        })}
      />,
    );
    expect(security.getByText('Enabled')).toBeTruthy();
    expect(security.getByText('Disabled')).toBeTruthy();
    expect(security.getByText('Available')).toBeTruthy();
  });

  it('renders a two-pane Settings hierarchy on tablets and preserves long untruncated headers', () => {
    mockWindowDimensions = { width: 1024, height: 768, scale: 1, fontScale: 2 };
    const result = render(
      <SettingsScreen
        {...fixture({
          section: 'profile',
          tenantLabel: 'Pukalakkatt Builders Edappally Operations and Security Workspace',
          roles: ['tenant-admin', 'security-operations-supervisor', 'incident-response-reviewer'],
        })}
      />,
    );
    expect(result.getByTestId('settings.tablet-layout')).toBeTruthy();
    expect(
      result.getAllByText('Pukalakkatt Builders Edappally Operations and Security Workspace')
        .length,
    ).toBeGreaterThan(0);
    expect(
      result.getByText('tenant-admin, security-operations-supervisor, incident-response-reviewer'),
    ).toBeTruthy();
  });

  it('keeps every destructive action behind its specific confirmation', () => {
    const actions = [
      ['sessions', 'Sign out other sessions', 'Sign out other sessions?', 'onSignOutOthers'],
      ['sessions', 'Sign out all sessions', 'Sign out all sessions?', 'onSignOutAll'],
      ['cache', 'Clear local cache', 'Clear local cache?', 'onClearCache'],
    ] as const;
    for (const [section, label, title, callback] of actions) {
      const handler = jest.fn();
      const result = render(<SettingsScreen {...fixture({ section, [callback]: handler })} />);
      fireEvent.press(result.getByLabelText(label));
      expect(result.getByText(title)).toBeTruthy();
      expect(handler).not.toHaveBeenCalled();
      fireEvent.press(result.getByTestId('confirmation-dialog.confirm'));
      expect(handler).toHaveBeenCalledTimes(1);
      result.unmount();
    }
  });

  it('renders a truthful read-only profile when no roles are returned', () => {
    const result = render(
      <SettingsScreen
        {...fixture({ section: 'profile', roles: [], permissionCount: 0, principalType: 'user' })}
      />,
    );
    expect(result.getByText('No roles returned')).toBeTruthy();
    expect(result.getByText('0 effective')).toBeTruthy();
  });
});
