import React from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ getParent: () => undefined }) }));
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, addEventListener: () => () => undefined, fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }) }));
import { InsightsButton, InsightsOverlayProvider } from '../../../src/redesign-v2/insights/InsightsOverlay';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

describe('Insights native modal safe-area layout', () => {
  it.each([
    { top: 24, bottom: 34, left: 12, right: 16 },
    null,
  ])('insets its own window and preserves the Back dismissal with insets %p', async (insets) => {
    const services = { session: { tenantId: 'tenant-1', principalId: 'actor-1' }, sites: [], names: { site: new Map() }, onOpenAccount: jest.fn() };
    const view = render(
      <SafeAreaInsetsContext.Provider value={insets}>
        <ThemeProvider scheme="light"><ServicesProvider value={services as never}><CapabilityProvider granted={['live']}><ScopeProvider>
          <InsightsOverlayProvider><InsightsButton /></InsightsOverlayProvider>
        </ScopeProvider></CapabilityProvider></ServicesProvider></ThemeProvider>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(view.queryByTestId('insights-modal-content')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Insights' }));
    await waitFor(() => expect(view.getByTestId('insights-modal-content')).toBeTruthy());
    expect(StyleSheet.flatten(view.getByTestId('insights-modal-content').props.style)).toEqual(expect.objectContaining({
      flex: 1, paddingTop: insets?.top ?? 0, paddingBottom: insets?.bottom ?? 0, paddingLeft: insets?.left ?? 0, paddingRight: insets?.right ?? 0,
    }));
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(view.queryByTestId('insights-modal-content')).toBeNull();
  });
});
