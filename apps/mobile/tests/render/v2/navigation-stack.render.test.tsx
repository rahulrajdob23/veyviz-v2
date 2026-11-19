import { act, render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { Linking, Text } from 'react-native';
import { RootNavigator, useRootNotificationIntake } from '../../../src/redesign-v2/navigation/RootNavigator';

let mockWarmListener: ((response: unknown) => void) | undefined;
let mockServerClear: (() => unknown) | undefined;
let mockWorkspaceId: string | undefined;
let mockScopeReady = true;
let mockScopeGeneration = 0;
const mockSetScope = jest.fn();
const mockWarm = jest.fn();
const mockResume = jest.fn();
const mockSwitch = jest.fn();
const mockClear = jest.fn(() => Promise.resolve());
const mockDiscard = jest.fn(() => Promise.resolve());
const mockIntentCurrent = jest.fn(() => true);
const mockCompletionCurrent = jest.fn(() => true);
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
    resumeDeferredTapAfterSiteSwitch: mockSwitch, clearDeferredTap: mockClear, discardDeferredTap: mockDiscard, isPendingIntentCurrent: mockIntentCurrent, isResolvedIntentCurrent: mockCompletionCurrent, acknowledgeNavigation: jest.fn(() => Promise.resolve()),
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
jest.mock('../../../src/redesign-v2/state/ScopeContext', () => ({
  useScope: () => ({ scope: { kind: 'all-sites' }, scopeReady: mockScopeReady, scopeGeneration: mockScopeGeneration, setScope: mockSetScope }),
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
const tapAccess = { notificationAccessRevision: 'a'.repeat(64), canOpenNotification: () => true, confirmNotificationSite: async () => true };
const tapResult = { status: 'resolved', notificationId: 'tap-a', completionGeneration: 2, target: { tenantId: 'tenant-a', resourceType: 'alert', resourceId: 'alert-a', screenId: 'e03-alert-detail-investigation' } };
const tapResponse = { notification: { request: { identifier: 'response-a', content: { data: { notificationId: 'tap-a' } } } } };
const tapController = (session: object | null = tapSession) => ({ session, api: tapApi, destination: session ? { route: 'Tabs' } : { route: 'Discovery' } }) as never;

describe('Root native notification authority', () => {
  beforeEach(() => {
    mockWorkspaceId = undefined;
    mockScopeReady = true;
    mockScopeGeneration = 0;
    mockWarm.mockReset().mockResolvedValue(tapResult);
    mockResume.mockReset().mockResolvedValue({ status: 'ignored', reason: 'no-pending-tap' });
    mockSwitch.mockReset();
    mockClear.mockClear();
    mockDiscard.mockClear(); mockIntentCurrent.mockReset().mockReturnValue(true); mockCompletionCurrent.mockReset().mockReturnValue(true);
    mockSetScope.mockClear();
  });

  afterEach(() => jest.restoreAllMocks());

  it('forwards the existing container ref and callbacks, retains viewport sizing and routes an authorized warm tap', async () => {
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    const navigationRef = React.createRef<any>();
    const onReady = jest.fn();
    const onStateChange = jest.fn();
    const initialState = { stale: false as const, type: 'stack', key: 'test-root', index: 0,
      routeNames: ['Tabs'], routes: [{ key: 'test-tabs', name: 'Tabs' }] };
    const view = render(<RootNavigator {...tapAccess} controller={tapController()} initialState={initialState} navigationRef={navigationRef} onReady={onReady} onStateChange={onStateChange} />);
    try {
      await waitFor(() => expect(navigationRef.current?.isReady()).toBe(true));
    } catch (error) {
      // Synthetic fixture only: retain the mounted state at the original failure.
      console.error('notification-navigation-readiness', JSON.stringify({
        refPresent: navigationRef.current != null,
        ready: navigationRef.current?.isReady() ?? null,
        onReadyCalls: onReady.mock.calls.length,
        tree: view.toJSON(),
      }));
      throw error;
    }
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
    const view = render(<RootNavigator {...tapAccess} controller={tapController()} navigationRef={navigationRef} />);
    await waitFor(() => expect(navigationRef.current?.isReady()).toBe(true));
    const readiness = jest.spyOn(navigationRef.current, 'isReady').mockReturnValue(false);
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    if (change === 'server') await act(async () => { await mockServerClear?.(); });
    else if (change === 'workspace') {
      mockWorkspaceId = 'tenant-b';
      view.rerender(<RootNavigator {...tapAccess} controller={tapController()} navigationRef={navigationRef} />);
    }
    else {
      view.rerender(<RootNavigator {...tapAccess} controller={tapController(change === 'logout' ? null : { ...tapSession, principalId: 'actor-b', sessionId: 'session-b' })} navigationRef={navigationRef} />);
      if (change === 'logout') view.rerender(<RootNavigator {...tapAccess} controller={tapController({ ...tapSession, sessionId: 'session-b' })} navigationRef={navigationRef} />);
    }
    readiness.mockRestore();
    await act(async () => { view.UNSAFE_getByType(NavigationContainer).props.onReady(); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    view.unmount();
  });

  it('a late notification resolution from an old actor cannot navigate after a new login', async () => {
    let finish!: (result: typeof tapResult) => void;
    mockWarm.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<RootNavigator {...tapAccess} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    view.rerender(<RootNavigator {...tapAccess} controller={tapController(null)} />);
    view.rerender(<RootNavigator {...tapAccess} controller={tapController({ ...tapSession, principalId: 'actor-b', sessionId: 'session-b' })} />);
    await act(async () => { finish(tapResult); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    expect(mockClear).toHaveBeenCalled();
    view.unmount();
  });

  it('resumes a deferred cold tap only after authentication mounts Tabs', async () => {
    const initialURL = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    const view = render(<RootNavigator {...tapAccess} controller={tapController(null)} />);
    try {
      expect(await view.findByText('Sign in')).toBeTruthy();
      expect(mockResume).not.toHaveBeenCalled();
      mockResume.mockResolvedValue(tapResult);
      view.rerender(<RootNavigator {...tapAccess} controller={tapController()} />);
      expect(await view.findByText('Opened alert-a')).toBeTruthy();
      expect(mockResume).toHaveBeenCalledWith(tapSession);
    } finally {
      view.unmount();
      initialURL.mockRestore();
    }
  });

  it('a delayed site-switch authorization cannot navigate an old target after a new login', async () => {
    let finish!: (result: typeof tapResult) => void;
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a' } });
    mockSwitch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<RootNavigator {...tapAccess} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(mockSwitch).toHaveBeenCalledWith(tapSession, 'site-a', { notificationId: 'tap-a', generation: 1 });
    view.rerender(<RootNavigator {...tapAccess} controller={tapController(null)} />);
    view.rerender(<RootNavigator {...tapAccess} controller={tapController({ ...tapSession, principalId: 'actor-b', sessionId: 'session-b' })} />);
    await act(async () => { finish(tapResult); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    view.unmount();
  });

  it('does not switch site or navigate when the person cancels', async () => {
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a' } });
    const confirm = jest.fn(async () => false);
    const view = render(<RootNavigator {...tapAccess} confirmNotificationSite={confirm} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(confirm).toHaveBeenCalledWith('Site A'); expect(mockSwitch).not.toHaveBeenCalled(); expect(mockDiscard).toHaveBeenCalledWith(tapSession, { notificationId: 'tap-a', generation: 1 });
    expect(view.queryByText('Opened alert-a')).toBeNull(); view.unmount();
  });

  it('does not switch site if the fresh owner read rejects the confirmed target', async () => {
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a' } });
    mockSwitch.mockResolvedValue({ status: 'ignored', reason: 'no-permitted-target' });
    const view = render(<RootNavigator {...tapAccess} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(mockSwitch).toHaveBeenCalled(); expect(mockSetScope).not.toHaveBeenCalled();
    expect(view.queryByText('Opened alert-a')).toBeNull(); view.unmount();
  });

  it('does not switch site if a newer intent superseded the completed owner read', async () => {
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a' } });
    mockSwitch.mockResolvedValue({ ...tapResult, target: { ...tapResult.target, siteId: 'site-a' } }); mockCompletionCurrent.mockReturnValue(false);
    const view = render(<RootNavigator {...tapAccess} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined()); await act(async () => { mockWarmListener?.(tapResponse); });
    expect(mockSwitch).toHaveBeenCalled(); expect(mockSetScope).not.toHaveBeenCalled(); expect(view.queryByText('Opened alert-a')).toBeNull(); view.unmount();
  });

  it('drops a notification that expires while site confirmation is open', async () => {
    let confirm!: (value: boolean) => void;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a', expiresAt: new Date(2000).toISOString() } });
    const view = render(<RootNavigator {...tapAccess} confirmNotificationSite={() => new Promise(resolve => { confirm = resolve; })} controller={tapController()} />);
    try {
      await waitFor(() => expect(mockWarmListener).toBeDefined()); await act(async () => { mockWarmListener?.(tapResponse); });
      clock.mockReturnValue(3000); await act(async () => confirm(true));
      expect(mockDiscard).toHaveBeenCalledWith(tapSession, { notificationId: 'tap-a', generation: 1 });
      expect(mockSwitch).not.toHaveBeenCalled(); expect(mockSetScope).not.toHaveBeenCalled(); expect(view.queryByText('Opened alert-a')).toBeNull();
    } finally { view.unmount(); clock.mockRestore(); }
  });

  it('does not expose a tap while current access revision is missing or scope is unresolved', async () => {
    const view = render(<RootNavigator {...tapAccess} notificationAccessRevision={undefined} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(view.queryByText('Opened alert-a')).toBeNull();
    mockScopeReady = false;
    view.rerender(<RootNavigator {...tapAccess} controller={tapController()} />);
    await act(async () => { mockWarmListener?.({ ...tapResponse, notification: { request: { ...tapResponse.notification.request, identifier: 'another' } } }); });
    expect(view.queryByText('Opened alert-a')).toBeNull(); view.unmount();
  });

  it('opens the same deferred tap when access first finishes loading', async () => {
    mockWarm.mockResolvedValue({ status: 'deferred', notificationId: 'tap-a', source: 'warm' });
    const view = render(<RootNavigator {...tapAccess} notificationAccessRevision={undefined} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    expect(mockResume).not.toHaveBeenCalled();
    expect(view.queryByText('Opened alert-a')).toBeNull();

    mockResume.mockResolvedValue(tapResult);
    view.rerender(<RootNavigator {...tapAccess} controller={tapController()} />);
    await waitFor(() => expect(view.getByText('Opened alert-a')).toBeTruthy());
    expect(mockClear).not.toHaveBeenCalled();
  });
  it('keeps a native tap received between navigator mounts', async () => {
    function Host({ ready }: { ready: boolean }) {
      const intake = useRootNotificationIntake(tapApi as never);
      return ready ? <RootNavigator {...tapAccess} controller={tapController()} notificationIntake={intake} /> : <Text>Loading access</Text>;
    }
    mockWarm.mockResolvedValue({ status: 'deferred', notificationId: 'tap-a', source: 'warm' });
    const view = render(<Host ready={false} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    const intakeListener = mockWarmListener;
    await act(async () => { intakeListener?.(tapResponse); });
    expect(mockWarm).toHaveBeenCalledWith({ notificationId: 'tap-a' });

    mockResume.mockResolvedValue(tapResult);
    view.rerender(<Host ready />);
    await waitFor(() => expect(view.getByText('Opened alert-a')).toBeTruthy());
    expect(mockWarmListener).toBe(intakeListener);
  });
  it('drops a pending site confirmation after the current capability is revoked', async () => {
    let confirm!: (value: boolean) => void;
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a' } });
    const view = render(<RootNavigator {...tapAccess} confirmNotificationSite={() => new Promise(resolve => { confirm = resolve; })} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined());
    await act(async () => { mockWarmListener?.(tapResponse); });
    view.rerender(<RootNavigator {...tapAccess} notificationAccessRevision={'b'.repeat(64)} canOpenNotification={() => false} controller={tapController()} />);
    await act(async () => confirm(true));
    expect(mockSwitch).not.toHaveBeenCalled(); expect(mockDiscard).toHaveBeenCalledWith(tapSession, { notificationId: 'tap-a', generation: 1 }); expect(view.queryByText('Opened alert-a')).toBeNull(); view.unmount();
  });

  it('drops a confirmation when scope generation changes even if the visible scope looks unchanged', async () => {
    let confirm!: (value: boolean) => void;
    mockWarm.mockResolvedValue({ ...tapResult, status: 'site-switch-required', intentGeneration: 1, target: { ...tapResult.target, siteId: 'site-a' } });
    const view = render(<RootNavigator {...tapAccess} confirmNotificationSite={() => new Promise(resolve => { confirm = resolve; })} controller={tapController()} />);
    await waitFor(() => expect(mockWarmListener).toBeDefined()); await act(async () => { mockWarmListener?.(tapResponse); });
    mockScopeGeneration = 2; view.rerender(<RootNavigator {...tapAccess} controller={tapController()} />);
    await act(async () => confirm(true)); expect(mockSwitch).not.toHaveBeenCalled(); expect(mockDiscard).toHaveBeenCalledWith(tapSession, { notificationId: 'tap-a', generation: 1 }); expect(mockSetScope).not.toHaveBeenCalled(); view.unmount();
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
