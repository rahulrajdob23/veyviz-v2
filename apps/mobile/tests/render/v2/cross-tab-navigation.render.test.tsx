import { CommonActions } from '@react-navigation/native';
import { navigateFromRootToTabScreen, navigateToTabScreen } from '../../../src/redesign-v2/navigation/crossTabNavigation';

describe('cross-tab destination intents', () => {
  it('clears a camera origin for unrelated alerts and preserves an explicit camera origin', () => {
    const tabs = { getState: () => ({ routeNames: ['Alerts'] }), navigate: jest.fn() };
    navigateToTabScreen({ getParent: () => tabs }, 'Alerts', 'AlertDetail', { alertId: 'notification-event' });
    expect(tabs.navigate).toHaveBeenLastCalledWith('Alerts', { screen: 'AlertDetail', params: { alertId: 'notification-event', cameraOrigin: undefined, returnTab: undefined }, initial: false });
    const cameraOrigin = { cameraId: 'camera-a', returnTab: 'Home' };
    navigateToTabScreen({ getParent: () => tabs }, 'Alerts', 'AlertDetail', { alertId: 'camera-event', cameraOrigin });
    expect(tabs.navigate).toHaveBeenLastCalledWith('Alerts', { screen: 'AlertDetail', params: { alertId: 'camera-event', cameraOrigin, returnTab: undefined }, initial: false });
  });
  it('replaces omitted incident filters on direct parent crosslinks and preserves explicitly active intent', () => {
    const tabs = { getState: () => ({ routeNames: ['Home', 'Alerts'] }), navigate: jest.fn() };
    const navigation = { getParent: () => tabs };
    const active = { status: 'active', cameraId: 'cam-1', siteId: 'site-1', from: 10, to: 20, timeBasis: 'detection_event_time', returnTab: 'Home' };
    navigateToTabScreen(navigation, 'Alerts', 'AlertsList', active);
    expect(tabs.navigate).toHaveBeenNthCalledWith(1, 'Alerts', { screen: 'AlertsList', initial: false, params: { view: 'incidents', ...active } });
    navigateToTabScreen(navigation, 'Alerts', 'AlertsList');
    expect(tabs.navigate).toHaveBeenNthCalledWith(2, 'Alerts', { screen: 'AlertsList', initial: false, params: {
      view: 'incidents', status: undefined, cameraId: undefined, siteId: undefined, from: undefined, to: undefined, timeBasis: undefined, returnTab: undefined,
    } });
  });

  it('replaces omitted incident filters in root dispatch and preserves new explicit window/status', () => {
    const navigation = { isReady: () => true, getRootState: () => ({ key: 'tabs', type: 'tab', routeNames: ['Home', 'Alerts'], routes: [] }), dispatch: jest.fn() };
    const params = { status: 'active', siteId: 'site-1', from: 10, to: 20, timeBasis: 'detection_event_time', returnTab: 'Home' };
    navigateFromRootToTabScreen(navigation as never, 'Alerts', 'AlertsList', params);
    expect(navigation.dispatch).toHaveBeenNthCalledWith(1, {
      ...CommonActions.navigate({ name: 'Alerts', params: { screen: 'AlertsList', initial: false, params: { view: 'incidents', cameraId: undefined, ...params } } }), target: 'tabs',
    });
    navigateFromRootToTabScreen(navigation as never, 'Alerts', 'AlertsList', { siteId: 'site-2' });
    expect(navigation.dispatch).toHaveBeenNthCalledWith(2, {
      ...CommonActions.navigate({ name: 'Alerts', params: { screen: 'AlertsList', initial: false, params: {
        view: 'incidents', status: undefined, cameraId: undefined, siteId: 'site-2', from: undefined, to: undefined, timeBasis: undefined, returnTab: undefined,
      } } }), target: 'tabs',
    });
  });

  it('targets the parent tab router directly and preserves its initial root', () => {
    const tabs = { getState: () => ({ routeNames: ['Home', 'Live', 'Alerts', 'More'] }), navigate: jest.fn() };
    const root = { navigate: jest.fn() };
    const middle = { getState: () => ({ routeNames: ['Detail'] }), getParent: () => tabs, navigate: jest.fn() };
    const params = { openCameraId: 'cam-1', returnTab: 'Alerts' };
    navigateToTabScreen({ getParent: () => middle }, 'Live', 'LiveGrid', params);
    expect(tabs.navigate).toHaveBeenCalledWith('Live', { screen: 'LiveGrid', params, initial: false });
    expect(middle.navigate).not.toHaveBeenCalled();
    expect(root.navigate).not.toHaveBeenCalled();
  });

  it('preserves nested initial:false in the legacy root fallback and safely handles no parent', () => {
    const parent = { navigate: jest.fn() };
    navigateToTabScreen({ getParent: () => parent }, 'More', 'Recordings', { cameraId: 'cam-1' });
    expect(parent.navigate).toHaveBeenCalledWith('Tabs', {
      screen: 'More', initial: false,
      params: { screen: 'Recordings', params: { cameraId: 'cam-1' }, initial: false },
    });
    expect(() => navigateToTabScreen({}, 'Live', 'LiveGrid')).not.toThrow();
  });

  it('dispatches to the real nested tab key rather than replaying a root Tabs route', () => {
    const navigation = {
      isReady: () => true,
      getRootState: () => ({ key: 'root', type: 'stack', routes: [
        { name: 'Auth', state: { key: 'auth', type: 'stack', routeNames: ['Login'], routes: [] } },
        { name: 'Workspace', state: { key: 'workspace', type: 'stack', routes: [
          { name: 'Tabs', state: { key: 'actual-tabs', type: 'tab', routeNames: ['Home', 'Live'], routes: [] } },
        ] } },
      ] }),
      dispatch: jest.fn(),
    };
    const params = { siteId: 'site-2', cameraHealth: 'online' };
    expect(navigateFromRootToTabScreen(navigation as never, 'Live', 'LiveGrid', params)).toBe(true);
    expect(navigation.dispatch).toHaveBeenCalledWith({
      ...CommonActions.navigate({ name: 'Live', params: { screen: 'LiveGrid', params, initial: false } }),
      target: 'actual-tabs',
    });
  });

  it('does not dispatch before readiness or when the requested tab is not registered', () => {
    const navigation = { isReady: () => false, getRootState: jest.fn(), dispatch: jest.fn() };
    expect(navigateFromRootToTabScreen(navigation as never, 'Live', 'LiveGrid')).toBe(false);
    expect(navigation.getRootState).not.toHaveBeenCalled();
    const ready = { ...navigation, isReady: () => true, getRootState: () => ({ key: 'tabs', type: 'tab', routeNames: ['Home'], routes: [] }) };
    expect(navigateFromRootToTabScreen(ready as never, 'Live', 'LiveGrid')).toBe(false);
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });
});
