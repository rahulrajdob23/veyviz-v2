// Revision R8 Step 3. index.js imports react-native-gesture-handler for the
// navigator gestures; without its jest setup, any suite mounting a navigator
// fails on the missing native module.
import 'react-native-gesture-handler/jestSetup';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { setI18n } from 'react-i18next';
import { changeAppLanguage, i18n } from './src/redesign-v2/i18n/instance';

setI18n(i18n);
beforeEach(async () => {
  // React Native's Jest mock supplies a function here. Render an active device
  // by default so lifecycle-aware screens receive a real state value.
  AppState.currentState = 'active';
  await AsyncStorage.clear?.();
  await changeAppLanguage('en', 'en-US');
});

// Use the package's stateful API mock; components can import the provider without native storage.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', languageCode: 'en', textDirection: 'ltr' }],
}));
jest.mock('expo', () => ({ reloadAppAsync: jest.fn().mockResolvedValue(undefined) }));

jest.setTimeout(10_000);

// Wiring the Home tab to its navigator was the first time a suite rendered a
// screen that asks whether the device is online, and netinfo's native module is
// undefined under jest: "Cannot read properties of undefined (reading
// 'isInternetReachable')". Report a connected device by default. A test that
// cares about the offline state overrides this with its own jest.mock - the
// point of the offline resource state is that it is reachable in a test, not
// that it is the default everywhere.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: () => () => undefined,
    fetch: async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' }),
    configure: () => undefined,
  },
  addEventListener: () => () => undefined,
  fetch: async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' }),
  useNetInfo: () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' }),
}));

jest.mock('@expo/vector-icons/MaterialIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const MaterialIcons = (props: Record<string, unknown>) =>
    React.createElement(Text, props, String(props.name ?? ''));
  MaterialIcons.glyphMap = {};
  return { __esModule: true, default: MaterialIcons };
});
