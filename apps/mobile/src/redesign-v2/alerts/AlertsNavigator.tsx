// apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx
import React, { useCallback, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AlertsListScreen } from './AlertsListScreen';
import { AlertDetailScreen } from './AlertDetailScreen';
import { useAlerts, useAlertSeverityCounts } from './useAlerts';
import type { ProjectedAlert } from './alertProjection';

export type AlertsStackParamList = {
  AlertsList: undefined;
  AlertDetail: { alertId: string };
};

const Stack = createNativeStackNavigator<AlertsStackParamList>();

function AlertsListRoute({
  navigation,
}: {
  navigation: { navigate: (screen: 'AlertDetail', params: { alertId: string }) => void };
}) {
  const state = useAlerts();
  const severityCounts = useAlertSeverityCounts();
  // The filter sheet is screen D4, which the design marks as a later batch and
  // no plan has built. Rather than open an empty sheet, the entry point is a
  // no-op here; wiring it is the filter task's job, not this navigator's.
  const [, setFilterOpen] = useState(false);

  const onOpenAlert = useCallback(
    (alert: ProjectedAlert) => navigation.navigate('AlertDetail', { alertId: alert.id }),
    [navigation],
  );

  return (
    <AlertsListScreen
      state={state}
      severityCounts={severityCounts}
      onOpenAlert={onOpenAlert}
      onOpenFilter={() => setFilterOpen(true)}
      onRetry={state.reload}
    />
  );
}

// A DEFAULT export taking no props. AlertsTab re-exports this, and a
// named-only export would make that re-export undefined - the tab would stay a
// placeholder with every test still green.
export default function AlertsNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AlertsList" component={AlertsListRoute} />
      {/* AlertDetail reads navigation and route itself: it deep-links across to
          the Live tab's CameraDetail, which needs the parent navigator. */}
      <Stack.Screen name="AlertDetail" component={AlertDetailScreen} />
    </Stack.Navigator>
  );
}
