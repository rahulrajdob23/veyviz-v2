import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { HelpScreen } from '../../../src/redesign-v2/more/HelpScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const services = {
  session: { tenantId: 'tenant-1', principalId: 'user-1', sessionId: 'session-1' },
};

function show(granted: string[]) {
  const navigation = { navigate: jest.fn() };
  const view = render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={granted}>
          <HelpScreen navigation={navigation as never} route={{} as never} />
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
  return { navigation, view };
}

describe('HelpScreen', () => {
  it('opens in-app notifications when that route is available', () => {
    const { navigation, view } = show(['notifications']);
    fireEvent.press(view.getByRole('button', { name: 'Review notifications' }));
    expect(navigation.navigate).toHaveBeenCalledWith('Notifications');
  });

  it('offers Settings when notifications are not available', () => {
    const { navigation, view } = show([]);
    fireEvent.press(view.getByRole('button', { name: 'Open Settings' }));
    expect(navigation.navigate).toHaveBeenCalledWith('Settings');
  });
});
