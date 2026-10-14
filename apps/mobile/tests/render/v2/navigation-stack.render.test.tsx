import { act, render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { Linking, Text } from 'react-native';
import { RootNavigator } from '../../../src/redesign-v2/navigation/RootNavigator';

let mockWarmListener: ((response: unknown) => void) | undefined;
let mockServerClear: (() => unknown) | undefined;
let mockWorkspaceId: string | undefined;
const mockWarm = jest.fn();
const mockResume = jest.fn();
const mockSwitch = jest.fn();
const mockClear = jest.fn(() => Promise.resolve());
jest.mock('expo-notifications', () => ({
  getLastNotificationResponseAsync: () => Promise.resolve(null),
  clearLastNotificationResponseAsync: () => Promise.resolve(),
  addNotificationResponseReceivedListener: (listener: (response: unknown) => void) => {
    mockWarmListener = listener;
    return { remove: () => { if (mockWarmListener === listener) mockWarmListener = undefined; } };
  },
}));
jest.mock('../../../src/services/mobileNotificationTapRuntime', () => ({
  NativeNotificationTapRuntime: jest.fn(() => ({
    handleColdStartTap: mockWarm, handleWarmTap: mockWarm,
    resumeDeferredTapAfterAuthentication: mockResume,
    resumeDeferredTapAfterSiteSwitch: mockSwitch, clearDeferredTap: mockClear,
  })),
}));
jest.mock('../../../src/services/mobileServerEndpoints', () => ({
  registerMobileServerSessionClear: (clear: () => unknown) => {
    mockServerClear = clear;
    return () => { if (mockServerClear === clear) mockServerClear = undefined; };
  },
}));
jest.mock('../../../src/redesign-v2/auth/AuthNavigator', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { AuthNavigator: () => <Text>Sign in</Text> };
});
jest.mock('../../../src/redesign-v2/auth/SplashScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { SplashScreen: () => <Text>Starting</Text> };
});
jest.mock('../../../src/redesign-v2/state/ServicesContext', () => ({
  useOptionalServices: () => ({ sites: [{ id: 'site-a', name: 'Site A' }], activeWorkspaceId: mockWorkspaceId }),
}));
jest.mock('../../../src/redesign-v2/navigation/AppTabs', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const { createBottomTabNavigator } = require('@react-navigation/bottom-tabs');
  const { createNativeStackNavigator } = require('@react-navigation/native-stack');
  const Tabs = createBottomTabNavigator();
  const Alerts = createNativeStackNavigator();
  const Home = () => <Text>Home root</Text>;
  const Detail = ({ route }: { route: { params?: { alertId?: string } } }) => <Text>{`Opened ${route.params?.alertId}`}</Text>;
  const AlertTab = () => <Alerts.Navigator><Alerts.Screen name="AlertsList" component={Home} /><Alerts.Screen name="AlertDetail" component={Detail} /></Alerts.Navigator>;
  return { AppTabs: () => <Tabs.Navigator><Tabs.Screen name="Home" component={Home} /><Tabs.Screen name="Alerts" component={AlertTab} /></Tabs.Navigator> };
});

const tapSession = { tenantId: 'tenant-a', principalId: 'actor-a', sessionId: 'session-a' };
const tapApi = {};
const tapResult = { status: 'resolved', notificationId: 'tap-a', target: { tenantId: 'tenant-a', resourceType: 'alert', resourceId: 'alert-a', screenId: 'e03-alert-detail-investigation' } };
const tapResponse = { notification: { request: { identifier: 'response-a', content: { data: { notificationId: 'tap-a' } } } } };
const tapController = (session: object | null = tapSession) => ({ session, api: tapApi, destination: session ? { route: 'Tabs' } : { route: 'Discovery' } }) as never;

describe('Root native notification authority', () => {
  beforeEach(() => {
    mockWorkspaceId = undefined;
    mockWarm.mockReset().mockResolvedValue(tapResult);
    mockResume.mockReset().mockResolvedValue({ status: 'ignored', reason: 'no-pending-tap' });
    mockSwitch.mockReset();
    mockClear.mockClear();
  });

  it('forwards the existing container ref and callbacks, retains viewport sizing and routes an authorized warm tap', async () => {
    const navigationRef = React.createRef<any>();
    const onReady = jest.fn();
    const onStateChange = jest.fn();
    const view = render(<RootNavigator controller={tapController()} navigationRef={navigationRef} onReady={onReady} onStateChange={onStateChange} />);
    await waitFor(() => expect(navigationRef.current?.isReady()).toBe(true));
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('navigation-viewport')).toBeTruthy();
    await act(async () => { view.getByTestId('navigation-viewport').props.onLayout({ nativeEvent: { layout: { height: 640 } } }); });
    expect(view.getByTestId('tabs-content-frame').props.style).toEqual({ height: 640, flexGrow: 0, flexShrink: 0 });
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(await view.findByText('Opened alert-a')).toBeTruthy();
    expect(onStateChange).toHaveBeenCalled();
    view.unmount();
    expect(navigationRef.current).toBeNull();
  });

  it.each(['logout', 'actor', 'server', 'workspace'] as const)('a queued resolved tap cannot navigate after %s authority changes', async (change) => {
    const navigationRef = React.createRef<any>();
    const view = render(<RootNavigator controller={tapController()} navigationRef={navigationRef} />);
    await waitFor(() => expect(navigationRef.current?.isReady()).toBe(true));
    const readiness = jest.spyOn(navigationRef.current, 'isReady').mockReturnValue(false);
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    if (change === 'server') await act(async () => { await mockServerClear?.(); });
    else if (change === 'workspace') {
      mockWorkspaceId = 'tenant-b';
      view.rerender(<RootNavigator controller={tapController()} navigationRef={navigationRef} />);
    }
    else {
      view.rerender(<RootNavigator controller={tapController(change === 'logout' ? null : { ...tapSession, principalId: 'actor-b', sessionId: 'session-b' })} navigationRef={navigationRef} />);
      if (change === 'logout') view.rerender(<RootNavigator controller={tapController({ ...tapSession, sessionId: 'session-b' })} navigationRef={navigationRef} />);
    }
    readiness.mockRestore();
    await act(async () => { view.UNSAFE_getByType(NavigationContainer).props.onReady(); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    view.unmount();
  });

  it('a late notification resolution from an old actor cannot navigate after a new login', async () => {
    let finish!: (result: typeof tapResult) => void;
    mockWarm.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<RootNavigator controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    view.rerender(<RootNavigator controller={tapController(null)} />);
    view.rerender(<RootNavigator controller={tapController({ ...tapSession, principalId: 'actor-b', sessionId: 'session-b' })} />);
    await act(async () => { finish(tapResult); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    expect(mockClear).toHaveBeenCalled();
    view.unmount();
  });

  it('resumes a deferred cold tap only after authentication mounts Tabs', async () => {
    const initialURL = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    const view = render(<RootNavigator controller={tapController(null)} />);
    try {
      expect(await view.findByText('Sign in')).toBeTruthy();
      expect(mockResume).not.toHaveBeenCalled();
      mockResume.mockResolvedValue(tapResult);
      view.rerender(<RootNavigator controller={tapController()} />);
      expect(await view.findByText('Opened alert-a')).toBeTruthy();
      expect(mockResume).toHaveBeenCalledWith(tapSession);
    } finally {
      view.unmount();
      initialURL.mockRestore();
    }
  });

  it('a delayed site-switch authorization cannot navigate an old target after a new login', async () => {
    let finish!: (result: typeof tapResult) => void;
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', target: { ...tapResult.target, siteId: 'site-a' } });
    mockSwitch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<RootNavigator controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(mockSwitch).toHaveBeenCalledWith(tapSession, 'site-a');
    view.rerender(<RootNavigator controller={tapController(null)} />);
    view.rerender(<RootNavigator controller={tapController({ ...tapSession, principalId: 'actor-b', sessionId: 'session-b' })} />);
    await act(async () => { finish(tapResult); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    view.unmount();
  });
});

// Revision R8 Step 6. Five planned suites mount a navigator; if the jest
// transform cannot handle @react-navigation this fails here, once, rather
// than five plans later.
const Stack = createNativeStackNavigator();

function Only() {
  return <Text>navigator mounted</Text>;
}

describe('react-navigation renders under jest-expo', () => {
  it('mounts a native stack and renders its screen', () => {
    const view = render(
      <NavigationContainer>
        <Stack.Navigator>
          <Stack.Screen name="Only" component={Only} />
        </Stack.Navigator>
      </NavigationContainer>,
    );

    expect(view.getByText('navigator mounted')).toBeTruthy();
  });
});
