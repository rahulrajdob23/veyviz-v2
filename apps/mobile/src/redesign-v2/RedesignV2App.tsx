import React from 'react';
import { StyleSheet, useColorScheme, View, type ViewProps } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ErrorState, LoadingSkeleton } from './design-system/components';
import { ThemeProvider, useTheme, type ThemeScheme } from './design-system/theme';
import { RootNavigator } from './navigation/RootNavigator';
import { resolveAccess } from './state/accessResolution';
import { CapabilityProvider } from './state/CapabilityContext';
import { ScopeProvider } from './state/ScopeContext';

// This package version's exported prop type loses PropsWithChildren under this
// React Native type graph. Runtime behavior remains the standard root view.
const GestureRootView = GestureHandlerRootView as React.ComponentType<
  React.PropsWithChildren<ViewProps>
>;

export type RedesignV2AppProps = {
  access?: unknown;
  scheme?: ThemeScheme;
};

function ResolvedApp({ access }: Pick<RedesignV2AppProps, 'access'>) {
  const theme = useTheme();
  const resolvedAccess = access === undefined ? undefined : resolveAccess(access);

  if (!resolvedAccess) {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <LoadingSkeleton lines={4} />
      </View>
    );
  }

  if (resolvedAccess.granted.length === 0) {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <ErrorState
          title="No mobile access"
          body="This account has no mobile capabilities. Ask an administrator to review its permissions."
        />
      </View>
    );
  }

  return (
    <CapabilityProvider granted={resolvedAccess.granted}>
      <ScopeProvider>
        <RootNavigator />
      </ScopeProvider>
    </CapabilityProvider>
  );
}

export function RedesignV2App({ access, scheme }: RedesignV2AppProps = {}) {
  const systemScheme = useColorScheme();
  const activeScheme = scheme ?? (systemScheme === 'light' ? 'light' : 'dark');

  return (
    <GestureRootView style={styles.app}>
      <ThemeProvider scheme={activeScheme}>
        <ResolvedApp access={access} />
      </ThemeProvider>
    </GestureRootView>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
});

export default RedesignV2App;
