import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { CommonActions, StackActions, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppTabs } from '../../../src/redesign-v2/navigation/AppTabs';
import type { TabParamList } from '../../../src/redesign-v2/navigation/routes';

jest.mock('../../../src/redesign-v2/navigation/tabs/HomeTab', () => {
  const React = require('react'), { Text } = require('react-native');
  const Stack = require('@react-navigation/native-stack').createNativeStackNavigator();
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'PortfolioHome', component: () => React.createElement(Text, null, 'Home root') }),
    React.createElement(Stack.Screen, { name: 'SiteOverview', component: () => React.createElement(Text, null, 'Site child') })) };
});
jest.mock('../../../src/redesign-v2/navigation/tabs/AlertsTab', () => {
  const React = require('react'), { Text } = require('react-native');
  const Stack = require('@react-navigation/native-stack').createNativeStackNavigator();
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'AlertsList', component: () => React.createElement(Text, null, 'Alerts root') }),
    React.createElement(Stack.Screen, { name: 'AlertDetail', component: () => React.createElement(Text, null, 'Alert child') })) };
});
jest.mock('../../../src/redesign-v2/navigation/tabs/PlatesTab', () => {
  const React = require('react'), { Text } = require('react-native');
  const Stack = require('@react-navigation/native-stack').createNativeStackNavigator();
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'PlatesList', component: () => React.createElement(Text, null, 'Plates root') }),
    React.createElement(Stack.Screen, { name: 'VehicleVisitDetail', component: () => React.createElement(Text, null, 'Visit child') })) };
});
jest.mock('../../../src/redesign-v2/navigation/tabs/LiveTab', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const Stack = require('@react-navigation/native-stack').createNativeStackNavigator();
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'LiveGrid', component: () => React.createElement(Text, null, 'Live grid root') }),
    React.createElement(Stack.Screen, { name: 'CameraDetail', component: () => React.createElement(Text, null, 'Camera child') })) };
});
jest.mock('../../../src/redesign-v2/navigation/tabs/MoreTab', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const Stack = require('@react-navigation/native-stack').createNativeStackNavigator();
  return { __esModule: true, default: () => React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } },
    React.createElement(Stack.Screen, { name: 'MoreHub', component: () => React.createElement(Text, null, 'More hub root') }),
    React.createElement(Stack.Screen, { name: 'Recordings', component: () => React.createElement(Text, null, 'Recording child') })) };
});

afterEach(() => { jest.restoreAllMocks(); });

test('opening and revisiting the default Alerts screen preserves its route without resetting the tabs', async () => {
  const navigation = createNavigationContainerRef<TabParamList>();
  const view = render(<ThemeProvider scheme="light"><NavigationContainer ref={navigation}><AppTabs /></NavigationContainer></ThemeProvider>);
  await view.findByText('Home root');
  const reset = jest.spyOn(CommonActions, 'reset');
  fireEvent.press(view.getByText('Alerts'));
  await view.findByText('Alerts root');
  const initial = navigation.getRootState().routes.find(route => route.name === 'Alerts')?.state?.routes[0];
  expect(initial?.name).toBe('AlertsList');
  fireEvent.press(view.getByText('More'));
  await view.findByText('More hub root');
  fireEvent.press(view.getByText('Alerts'));
  await view.findByText('Alerts root');
  expect(navigation.getRootState().routes.find(route => route.name === 'Alerts')?.state?.routes[0]).toEqual(initial);
  expect(reset).not.toHaveBeenCalled();
});

test('user tab presses atomically select existing landing routes, preserve manual filters and clear Alerts crosslink intent', async () => {
  const navigation = createNavigationContainerRef<TabParamList>();
  const view = render(<ThemeProvider scheme="light"><NavigationContainer ref={navigation}><AppTabs /></NavigationContainer></ThemeProvider>);
  await view.findByText('Home root');
  const open = async (name: string, screen: string, params?: Record<string, unknown>) => {
    await act(async () => { navigation.dispatch(CommonActions.navigate({ name, params: { screen, params, initial: false } })); });
  };
  const liveFilters = { siteId: 'manual-site', cameraHealth: 'online' };
  await open('Live', 'LiveGrid', liveFilters);
  await view.findByText('Live grid root');
  await open('Live', 'CameraDetail');
  await view.findByText('Camera child');
  const liveBefore = navigation.getRootState();
  const liveTab = liveBefore.routes.find(route => route.name === 'Live');
  const liveLanding = liveTab?.state?.routes.find(route => route.name === 'LiveGrid');
  const resetIntent = jest.spyOn(CommonActions, 'reset');
  const popToTop = jest.spyOn(StackActions, 'popToTop');
  fireEvent.press(view.getByText('Live'));
  await view.findByText('Live grid root');
  expect(resetIntent).toHaveBeenCalledTimes(1);
  const liveReset = resetIntent.mock.calls[0][0];
  expect(liveReset).toMatchObject({ key: liveBefore.key, index: liveBefore.routes.findIndex(route => route.name === 'Live') });
  expect(liveReset?.routes?.find(route => route.name === 'Live')).toMatchObject({ key: liveTab?.key, params: {}, state: {
    index: 0, routes: [{ ...liveLanding, name: 'LiveGrid', params: liveFilters }],
  } });
  expect(popToTop).not.toHaveBeenCalled();
  await waitFor(() => {
    // getRootState hydrates child navigators; the dispatched tab state need not embed them.
    expect(navigation.getRootState().routes.filter(route => route.name !== 'Live'))
      .toEqual(liveBefore.routes.filter(route => route.name !== 'Live'));
    const live = navigation.getRootState().routes.find((route) => route.name === 'Live')?.state;
    expect(live?.routes.map((route) => route.name)).toEqual(['LiveGrid']);
    expect(live?.routes[0].key).toBe(liveLanding?.key);
    expect(live?.routes[0].params).toEqual(liveFilters);
    const tabParams = navigation.getRootState().routes.find(route => route.name === 'Live')?.params;
    for (const key of ['state', 'screen', 'params', 'initial', 'pop', 'merge', 'path']) expect(tabParams ?? {}).not.toHaveProperty(key);
  });
  await open('More', 'Recordings');
  await view.findByText('Recording child');
  const incidentFilters = { cameraId: 'camera-a', from: 100, to: 200, status: 'active', timeBasis: 'detection_event_time' };
  await open('Alerts', 'AlertsList', { ...incidentFilters, view: 'events', siteId: 'old-site', returnTab: 'Home' });
  await view.findByText('Alerts root');
  fireEvent.press(view.getByText('Home'));
  await view.findByText('Home root');
  const moreBefore = navigation.getRootState();
  const moreTab = moreBefore.routes.find(route => route.name === 'More');
  const moreLanding = moreTab?.state?.routes.find(route => route.name === 'MoreHub');
  resetIntent.mockClear();
  fireEvent.press(view.getByText('More'));
  await view.findByText('More hub root');
  expect(resetIntent).toHaveBeenCalledTimes(1);
  const moreReset = resetIntent.mock.calls[0][0];
  expect(moreReset).toMatchObject({ key: moreBefore.key, index: moreBefore.routes.findIndex(route => route.name === 'More') });
  expect(moreReset?.routes?.find(route => route.name === 'More')).toMatchObject({ key: moreTab?.key, params: {}, state: {
    index: 0, routes: [{ ...moreLanding, name: 'MoreHub', params: moreLanding?.params }],
  } });
  expect(popToTop).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(navigation.getRootState().routes.filter(route => route.name !== 'More'))
      .toEqual(moreBefore.routes.filter(route => route.name !== 'More'));
    const more = navigation.getRootState().routes.find((route) => route.name === 'More')?.state;
    expect(more?.routes.map((route) => route.name)).toEqual(['MoreHub']);
    expect(more?.routes[0].key).toBe(moreLanding?.key);
    const tabParams = navigation.getRootState().routes.find(route => route.name === 'More')?.params;
    for (const key of ['state', 'screen', 'params', 'initial', 'pop', 'merge', 'path']) expect(tabParams ?? {}).not.toHaveProperty(key);
  });
  expect(navigation.getRootState().routes.find(route => route.name === 'Alerts')?.state?.routes[0].params)
    .toMatchObject({ ...incidentFilters, view: 'events', siteId: 'old-site', returnTab: 'Home' });
  await open('More', 'Recordings');
  await view.findByText('Recording child');
  for (const [tab, child, childText, rootText] of [
    ['Home', 'SiteOverview', 'Site child', 'Home root'],
    ['Alerts', 'AlertDetail', 'Alert child', 'Alerts root'],
    ['Plates', 'VehicleVisitDetail', 'Visit child', 'Plates root'],
  ]) {
    await open(tab, child);
    await view.findByText(childText);
    fireEvent.press(view.getByText(tab));
    await view.findByText(rootText);
    expect(view.queryByText(childText)).toBeNull();
    if (tab === 'Alerts') {
      const alerts = navigation.getRootState().routes.find(route => route.name === 'Alerts')?.state;
      expect(alerts?.routes[0].params).toEqual({ view: 'incidents', siteId: undefined, cameraId: undefined, from: undefined, to: undefined, timeBasis: undefined, status: undefined, returnTab: undefined });
    }
  }
});
