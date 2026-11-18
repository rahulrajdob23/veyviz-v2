import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { AppTabs } from '../../../src/redesign-v2/navigation/AppTabs';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';

// Keep a real nested stack so the test exercises the focused child route and
// scene lifetime. The player stands in for the native media module only.
jest.mock('../../../src/redesign-v2/navigation/tabs/MoreTab', () => {
  const React = require('react');
  const { Text, Pressable, View } = require('react-native');
  const { createNativeStackNavigator } = require('@react-navigation/native-stack');
  const Stack = createNativeStackNavigator();
  const Hub = () => React.createElement(Text, null, 'More hub');
  const Reports = () => React.createElement(Text, null, 'Reports reader');
  function Player({ navigation }: { navigation: { goBack(): void } }) {
    const [position, setPosition] = React.useState(0);
    return React.createElement(View, null,
      React.createElement(Text, null, `Paused position ${position}`),
      React.createElement(Pressable, { onPress: () => setPosition(1) }, React.createElement(Text, null, 'Mark paused position')),
      React.createElement(Pressable, { onPress: () => navigation.goBack() }, React.createElement(Text, null, 'Close recording')),
    );
  }
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'MoreHub', component: Hub }),
    React.createElement(Stack.Screen, { name: 'RecordingPlayer', component: Player }),
    React.createElement(Stack.Screen, { name: 'Reports', component: Reports }),
  ) };
});

jest.mock('../../../src/redesign-v2/navigation/tabs/AlertsTab', () => {
  const React = require('react');
  const { Text, Pressable } = require('react-native');
  const { createNativeStackNavigator } = require('@react-navigation/native-stack');
  const Stack = createNativeStackNavigator();
  const List = () => React.createElement(Text, null, 'Alert queue');
  const Evidence = ({ navigation }: { navigation: { goBack(): void } }) =>
    React.createElement(Pressable, { onPress: () => navigation.goBack() }, React.createElement(Text, null, 'Close evidence'));
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'AlertsList', component: List }),
    React.createElement(Stack.Screen, { name: 'EvidenceViewer', component: Evidence }),
  ) };
});

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');

function rotate(width: number, height: number) {
  act(() => {
    const size = { width, height, scale: 2, fontScale: 1 };
    Dimensions.set({ window: size, screen: size });
  });
}

afterEach(() => {
  act(() => Dimensions.set({ window: originalWindow, screen: originalScreen }));
});

function mount(child: 'RecordingPlayer' | 'Reports' | 'EvidenceViewer') {
  const evidence = child === 'EvidenceViewer';
  return render(
    <SafeAreaInsetsContext.Provider value={{ top: 0, left: 0, right: 0, bottom: 24 }}>
      <ThemeProvider scheme="dark">
        <NavigationContainer initialState={{ index: evidence ? 2 : 4, routes: [
          { name: 'Home' }, { name: 'Live' },
          { name: 'Alerts', state: evidence ? { index: 1, routes: [{ name: 'AlertsList' }, { name: 'EvidenceViewer' }] } : undefined },
          { name: 'Plates' },
          { name: 'More', state: evidence ? undefined : { index: 1, routes: [{ name: 'MoreHub' }, { name: child }] } },
        ] }}>
          <AppTabs />
        </NavigationContainer>
      </ThemeProvider>
    </SafeAreaInsetsContext.Provider>,
  );
}

function barHeight(view: ReturnType<typeof render>) {
  const bar = view.UNSAFE_getByProps({ role: 'tablist' }).parent;
  return StyleSheet.flatten(bar?.props.style).height;
}

it('frees landscape recording space without replacing its scene and restores navigation on return', async () => {
  rotate(360, 720);
  const view = mount('RecordingPlayer');
  await view.findByText('Paused position 0');
  fireEvent.press(view.getByText('Mark paused position'));
  const normalHeight = barHeight(view);
  expect(normalHeight).toBeGreaterThan(44);

  rotate(720, 360);
  expect(view.getByText('Paused position 1')).toBeTruthy();
  expect(barHeight(view)).toBe(0);

  rotate(360, 720);
  expect(view.getByText('Paused position 1')).toBeTruthy();
  expect(barHeight(view)).toBe(normalHeight);

  rotate(720, 360);
  fireEvent.press(view.getByText('Close recording'));
  await view.findByText('More hub');
  expect(barHeight(view)).toBe(normalHeight);
});

it('keeps navigation available on other More screens in landscape', async () => {
  rotate(720, 360);
  const view = mount('Reports');
  await view.findByText('Reports reader');
  expect(barHeight(view)).toBeGreaterThan(44);
});

it('frees landscape space for alert evidence and restores tabs after closing', async () => {
  rotate(720, 360);
  const view = mount('EvidenceViewer');
  await view.findByText('Close evidence');
  expect(barHeight(view)).toBe(0);
  fireEvent.press(view.getByText('Close evidence'));
  await view.findByText('Alert queue');
  expect(barHeight(view)).toBeGreaterThan(44);
});
