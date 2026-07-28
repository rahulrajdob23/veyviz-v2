// apps/mobile/src/redesign-v2/insights/PlatesNavigator.tsx
//
// The Plates tab's stack. LnprListScreen and VehicleVisitDetailScreen were both
// written and tested with nothing mounting them, because the build shipped an
// Insights tab in the slot the design gives to Plates
// (Veyviz Mobile v2.dc.html line 1315). This file is that connection.
import React, { useCallback } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { LnprListScreen } from './LnprListScreen';
import { projectLnprVisits, type ProjectedVehicleVisit } from './lnprProjection';
import { VehicleVisitDetailScreen } from './VehicleVisitDetailScreen';

export type PlatesStackParamList = {
  PlatesList: undefined;
  VehicleVisitDetail: { visitId: string };
};

const Stack = createNativeStackNavigator<PlatesStackParamList>();

function useVehicleVisits() {
  const services = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const loader = useCallback(async (): Promise<LoaderResult<ProjectedVehicleVisit[]>> => {
    const result = await services.api.getLnprVisits(services.session, siteId, 1);
    if (!result.ok) return { ok: false, error: result.error };
    const visits = projectLnprVisits(result.data, services.names);
    return {
      ok: true,
      data: visits,
      // One page is a floor, not a total. The banner has to say so, or the
      // search box quietly lies about what it is searching.
      truncation:
        result.data.length >= PAGE_LIMIT ? { shown: visits.length, capped: true } : undefined,
    };
  }, [services, siteId]);

  return useResource<ProjectedVehicleVisit[]>(loader, { isEmpty: (rows) => rows.length === 0 });
}

// Alerts owns AlertDetail, not this stack, and cross-tab param lists are
// deliberately not imported here - see routes.ts's own note (R7 Step 2).
type NavigatesAcrossTabs = { getParent: () => unknown };

function openRelatedAlert(navigation: NavigatesAcrossTabs, alertRef: string) {
  const parent = navigation.getParent() as
    | { navigate: (name: string, params?: unknown) => void }
    | undefined;
  parent?.navigate('Tabs', {
    screen: 'Alerts',
    params: { screen: 'AlertDetail', params: { alertId: alertRef } },
  });
}

export default function PlatesNavigator() {
  const services = useServices();
  const state = useVehicleVisits();

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="PlatesList">
        {({ navigation }: NativeStackScreenProps<PlatesStackParamList, 'PlatesList'>) => (
          <LnprListScreen
            onOpenVisit={(visit: ProjectedVehicleVisit) =>
              navigation.navigate('VehicleVisitDetail', { visitId: visit.id })
            }
            onReauthenticate={services.onRequestReauth}
            onRetry={state.reload}
            state={state}
          />
        )}
      </Stack.Screen>
      <Stack.Screen name="VehicleVisitDetail">
        {({
          navigation,
          route,
        }: NativeStackScreenProps<PlatesStackParamList, 'VehicleVisitDetail'>) => (
          <VehicleVisitDetailScreen
            onBack={() => navigation.goBack()}
            // The evidence viewer belongs to the Alerts stack and takes an
            // alertId, not a visitId - there is no registered screen a visit's
            // own evidence opens in. Rather than navigate somewhere that does
            // not exist, the related alert is the only honest destination, so
            // evidence stays where the plan that builds it will put it.
            onOpenEvidence={() => undefined}
            onOpenRelatedAlert={(alertRef: string) => openRelatedAlert(navigation, alertRef)}
            onReauthenticate={services.onRequestReauth}
            visitId={route.params.visitId}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
