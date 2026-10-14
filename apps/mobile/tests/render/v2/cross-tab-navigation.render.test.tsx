import { CommonActions } from '@react-navigation/native';
import { navigateFromRootToTabScreen, navigateToTabScreen } from '../../../src/redesign-v2/navigation/crossTabNavigation';

describe('cross-tab destination intents', () => {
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
