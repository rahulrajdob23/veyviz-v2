import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { CommonActions, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppTabs } from '../../../src/redesign-v2/navigation/AppTabs';
import type { TabParamList } from '../../../src/redesign-v2/navigation/routes';

jest.mock('../../../src/redesign-v2/navigation/tabs/HomeTab', () => ({
  __esModule: true, default: () => require('react').createElement(require('react-native').Text, null, 'Home root'),
}));
jest.mock('../../../src/redesign-v2/navigation/tabs/AlertsTab', () => ({
  __esModule: true, default: () => require('react').createElement(require('react-native').Text, null, 'Alerts root'),
}));
jest.mock('../../../src/redesign-v2/navigation/tabs/PlatesTab', () => ({
  __esModule: true, default: () => require('react').createElement(require('react-native').Text, null, 'Plates root'),
}));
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
  const open = async (name: string, screen: string) => {
    await act(async () => { navigation.dispatch(CommonActions.navigate({ name, params: { screen, initial: false } })); });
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
});
