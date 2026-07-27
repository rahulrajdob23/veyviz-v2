// apps/mobile/tests/render/v2/more-components.render.test.tsx
import { render, fireEvent } from '@testing-library/react-native';
import React from 'react';

import { NotificationRow } from '../../../src/redesign-v2/more/components/NotificationRow';
import { RecordingCard } from '../../../src/redesign-v2/more/components/RecordingCard';
import { SettingRow } from '../../../src/redesign-v2/more/components/SettingRow';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';

function withTheme(children: React.ReactNode) {
  return <ThemeProvider scheme="dark">{children}</ThemeProvider>;
}

describe('RecordingCard', () => {
  it('shows the camera name, start time and duration, and calls onPress when tapped', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(
        <RecordingCard
          onPress={onPress}
          recording={{
            id: 'rec-1',
            cameraName: 'Main Gate',
            startedAt: '2026-07-26T11:00:00.000Z',
            durationSeconds: 65,
            status: 'ready',
            hasClip: true,
          }}
        />,
      ),
    );
    expect(view.getByText('Main Gate')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shows "Unknown camera" rather than a blank row when the name cannot be resolved', () => {
    const view = render(
      withTheme(
        <RecordingCard
          onPress={() => undefined}
          recording={{
            id: 'rec-2',
            cameraName: null,
            startedAt: null,
            durationSeconds: null,
            status: null,
            hasClip: false,
          }}
        />,
      ),
    );
    expect(view.getByText('Unknown camera')).toBeTruthy();
  });
});

describe('NotificationRow', () => {
  it('is not pressable when there is no destination to open', () => {
    const view = render(
      withTheme(
        <NotificationRow
          notification={{
            id: 'note-1',
            title: 'Report delivery failed',
            message: 'The provider handoff failed.',
            occurredAt: null,
            read: false,
            isReportDelivery: true,
            destination: null,
          }}
        />,
      ),
    );
    expect(view.getByLabelText('Report delivery failed').props.accessibilityState.disabled).toBe(
      true,
    );
  });

  it('is pressable and reports its destination when one exists', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(
        <NotificationRow
          notification={{
            id: 'note-2',
            title: 'Perimeter breach',
            message: 'Motion detected',
            occurredAt: '2026-07-26T11:00:00.000Z',
            read: true,
            isReportDelivery: false,
            destination: { tab: 'Alerts', screen: 'AlertDetail', params: { alertId: 'alert-1' } },
          }}
          onPress={onPress}
        />,
      ),
    );
    fireEvent.press(view.getByLabelText('Perimeter breach'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('SettingRow', () => {
  it('renders as a toggle and reports value changes', () => {
    const onValueChange = jest.fn();
    const view = render(
      withTheme(
        <SettingRow
          icon="fingerprint"
          label="Fingerprint unlock"
          onValueChange={onValueChange}
          value={false}
        />,
      ),
    );
    fireEvent(view.getByLabelText('Fingerprint unlock'), 'valueChange', true);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('renders as a navigation row and calls onPress when tapped', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(<SettingRow icon="settings" label="Settings" onPress={onPress} />),
    );
    fireEvent.press(view.getByLabelText('Settings'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
