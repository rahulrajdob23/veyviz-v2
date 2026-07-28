// apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx
//
// Owns the Alerts queue's filter state (alertFilters.ts) and feeds the pure
// AlertsListScreen. Screens are pure props, navigators fetch - see
// AlertsListScreen.tsx's own header note.
import React, { useCallback, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useServices } from '../state/ServicesContext';
import { AlertsListScreen } from './AlertsListScreen';
import { AlertDetailScreen } from './AlertDetailScreen';
import { AlertFilterSheet, type AlertFilterFacet } from './components/AlertFilterSheet';
import { useAlerts, useAlertFacets } from './useAlerts';
import {
  NO_ALERT_FILTERS,
  buildCategoryChips,
  buildSeverityChips,
  isPlaceFilterActive,
  toAlertQuery,
  toCategoryFacetQuery,
  toSeverityFacetQuery,
  type AlertFilterState,
  type AlertSeverityKey,
} from './alertFilters';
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
  const services = useServices();
  const [filters, setFilters] = useState<AlertFilterState>(NO_ALERT_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);

  const state = useAlerts(toAlertQuery(filters), filters.siteId ?? undefined);

  // The category rail and the headline critical count both read a place-only
  // scope (alertFilters.ts's own note on toCategoryFacetQuery), so one request
  // serves both: the response's bySeverity is the unfiltered-by-category count
  // the critical headline needs, and its byCategory drives the category rail.
  const placeFacets = useAlertFacets(toCategoryFacetQuery(filters), filters.siteId ?? undefined);
  // The severity rail alone follows the chosen category. With no category
  // chosen that is the same request as placeFacets, so it is skipped and
  // placeFacets is reused rather than asking the server twice for one answer.
  const categoryScoped = filters.category !== null;
  const severityFacets = useAlertFacets(
    toSeverityFacetQuery(filters),
    filters.siteId ?? undefined,
    categoryScoped,
  );

  const categoryChips = buildCategoryChips(placeFacets, filters.category);
  const severityChips = buildSeverityChips(
    categoryScoped ? severityFacets : placeFacets,
    filters.severity,
  );
  const criticalCount =
    buildSeverityChips(placeFacets, filters.severity).find((chip) => chip.key === 'critical')
      ?.count ?? null;

  const onOpenAlert = useCallback(
    (alert: ProjectedAlert) => navigation.navigate('AlertDetail', { alertId: alert.id }),
    [navigation],
  );

  const sites: readonly AlertFilterFacet[] = services.sites;
  const zones: readonly AlertFilterFacet[] = Array.from(services.names.zone, ([id, name]) => ({
    id,
    name,
  }));

  return (
    <>
      <AlertsListScreen
        categoryChips={categoryChips}
        criticalCount={criticalCount}
        filterActive={isPlaceFilterActive(filters)}
        onOpenAlert={onOpenAlert}
        onOpenFilter={() => setFilterOpen(true)}
        onRetry={state.reload}
        onSelectCategory={(category) => setFilters((current) => ({ ...current, category }))}
        onSelectSeverity={(severity: AlertSeverityKey) =>
          setFilters((current) => ({ ...current, severity }))
        }
        severityChips={severityChips}
        state={state}
      />
      <AlertFilterSheet
        filters={filters}
        onApply={(next) => {
          setFilters((current) => ({ ...current, ...next }));
          setFilterOpen(false);
        }}
        onClose={() => setFilterOpen(false)}
        sites={sites}
        visible={filterOpen}
        zones={zones}
      />
    </>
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
