import React from 'react';
import { NavigationContainer } from '@react-navigation/native';

import { AuthNavigator } from '../auth/AuthNavigator';
import { SplashScreen } from '../auth/SplashScreen';
import type { AuthController } from '../auth/useAuthController';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import type { RootStackParamList } from './routes';

export function RootNavigator({ controller }: { controller: AuthController }) {
  const destination = controller.destination;
  return (
    <NavigationContainer<RootStackParamList> linking={buildLinkingConfig()}>
      {destination === null ? (
        <SplashScreen />
      ) : destination.route === 'Tabs' ? (
        <AppTabs />
      ) : (
        <AuthNavigator controller={controller} key={destination.route} />
      )}
    </NavigationContainer>
  );
}
