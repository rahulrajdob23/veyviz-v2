import React from 'react';
import { act, render } from '@testing-library/react-native';

jest.mock('expo-video', () => {
  const ReactRuntime = require('react');
  const { View } = require('react-native');
  return {
    useVideoPlayer: () => ({}),
    VideoView: (props: Record<string, unknown>) => ReactRuntime.createElement(View, props),
  };
});
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-notifications', () => ({
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getPermissionsAsync: jest.fn(async () => ({ granted: false, status: 'denied' })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  removeNotificationSubscription: jest.fn(),
  setNotificationHandler: jest.fn(),
}));

import { NativeApp } from '../../src/native/NativeApp';

describe('NativeApp hook structure', () => {
  it('mounts bootstrap without an invalid nested hook call', async () => {
    const result = render(<NativeApp />);
    await act(async () => {});
    expect(result.toJSON()).toBeTruthy();
    result.unmount();
  });
});
