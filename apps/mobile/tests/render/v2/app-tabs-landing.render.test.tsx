import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { CommonActions, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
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

test('user Live and More presses clear old children; programmatic targets still open exact children', async () => {
  const navigation = createNavigationContainerRef<TabParamList>();
  const view = render(<ThemeProvider scheme="light"><NavigationContainer ref={navigation}><AppTabs /></NavigationContainer></ThemeProvider>);
  await view.findByText('Home root');
  const open = async (name: string, screen: string, params?: Record<string, unknown>) => {
    await act(async () => { navigation.dispatch(CommonActions.navigate({ name, params: { screen, params, initial: false } })); });
  };
  await open('Live', 'CameraDetail');
  await view.findByText('Camera child');
  fireEvent.press(view.getByText('Live'));
  await view.findByText('Live grid root');
  await waitFor(() => {
    const live = navigation.getRootState().routes.find((route) => route.name === 'Live')?.state;
    expect(live?.routes.map((route) => route.name)).toEqual(['LiveGrid']);
  });
  await open('More', 'Recordings');
  await view.findByText('Recording child');
  const incidentFilters = { cameraId: 'camera-a', from: 100, to: 200, status: 'active', timeBasis: 'detection_event_time' };
  await open('Alerts', 'AlertsList', { ...incidentFilters, view: 'events', siteId: 'old-site', returnTab: 'Home' });
  await view.findByText('Alerts root');
  fireEvent.press(view.getByText('Home'));
  await view.findByText('Home root');
  fireEvent.press(view.getByText('More'));
  await view.findByText('More hub root');
  await waitFor(() => {
    const more = navigation.getRootState().routes.find((route) => route.name === 'More')?.state;
    expect(more?.routes.map((route) => route.name)).toEqual(['MoreHub']);
  });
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
      expect(alerts?.routes[0].params).toMatchObject({ ...incidentFilters, view: 'incidents', siteId: undefined, returnTab: undefined });
    }
  }
});
