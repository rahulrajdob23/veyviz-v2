import { useAppLanguage } from '../i18n';
import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx
//
// Owns the Alerts queue's filter state (alertFilters.ts) and feeds the pure
// AlertsListScreen. Screens are pure props, navigators fetch - see
// AlertsListScreen.tsx's own header note.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { AlertsListScreen } from './AlertsListScreen';
import {
  AlertDetailScreen,
  returnFromAlertDetail,
  toEvidence,
  type AlertDetailNavigation,
  type AlertDetailRouteParams,
} from './AlertDetailScreen';
import { EvidenceViewerScreen, type EvidenceViewerAlert } from './EvidenceViewerScreen';
import { projectAlertDetail } from './alertDetailProjection';
import { useVisibleAlertScreen } from './useAlertEvidence';
import { AlertFilterSheet, type AlertFilterFacet } from './components/AlertFilterSheet';
import { useAlerts, useAlertFacets } from './useAlerts';
import {
  NO_ALERT_FILTERS,
  buildCategoryChips,
  buildSeverityChips,
  alertTimeWindow,
  hasAlertFilters,
  toAlertQuery,
  toCategoryFacetQuery,
  toSeverityFacetQuery,
  type AlertFilterState,
} from './alertFilters';
import { resolveAlertSearchTypeAliases, type ProjectedAlert } from './alertProjection';
import { resolveIncidentWindow, type IncidentWindow } from './incidentWindowIntent';
import { AppShell, ErrorState, ResourceBoundary } from '../design-system/components';
import { useResource, type LoaderResult } from '../state/useResource';

import { IncidentListScreen, IncidentDetailScreen, type IncidentListParams, type SharedIncidentFilters } from './IncidentScreens';

export type AlertsStackParamList = {
  // Opened from a camera, the queue holds that camera's alerts. Opened from the tab
  // bar it holds everything, as before.
  AlertsList: (Omit<Partial<IncidentListParams>, 'view'> & { view?: 'incidents' | 'events' }) | undefined;
  IncidentDetail: { incidentId: string; returnTab?: 'Home' };
  AlertDetail: AlertDetailRouteParams;
  EvidenceViewer: { alertId: string };
};

const Stack = createNativeStackNavigator<AlertsStackParamList>();

function RawAlertsListRoute({
  navigation,
  route,
  onViewIncidents,
  shared,
}: {
  navigation: {
    navigate: (screen: 'AlertDetail', params: AlertDetailRouteParams) => void;
    setParams: (params: NonNullable<AlertsStackParamList['AlertsList']>) => void;
  };
  route: { params?: AlertsStackParamList['AlertsList'] };
  onViewIncidents?: () => void;
  shared?: SharedIncidentFilters;
}) {
  const { t } = useTranslation('alerts');
  const { locale } = useAppLanguage();
  const services = useServices();
  const [localFilters, setLocalFilters] = useState<AlertFilterState>(NO_ALERT_FILTERS);
  const filters = shared?.filters ?? localFilters;
  const setFilters = shared?.setFilters ?? setLocalFilters;
  const [filterOpen, setFilterOpen] = useState(false);
  const params = route.params;
  const windowQuery = alertTimeWindow(filters.timeRange, { from: params?.from, to: params?.to });
  const windowed = windowQuery.from !== undefined || windowQuery.to !== undefined;
  const searchTypeAliases = resolveAlertSearchTypeAliases(shared?.querySearch ?? '');
  const rawQuery = { ...windowQuery, ...(shared ? { status: undefined, search: shared.querySearch || undefined, ...(searchTypeAliases ? { searchTypeAliases } : {}) } : {}) };
  // Held on the route rather than in state: arriving from a second camera has to
  // replace the first one's queue, and route params are what the Live tab can
  // actually reach across the tab bar.
  const cameraId = route.params?.cameraId?.trim() || undefined;

  // TopBar always draws a ScopeSelector on a tab root (TopBar.tsx), so the owner
  // sees one on this screen whether or not this file reads it. It used to be
  // decoration only: picking a site up there changed nothing here, because this
  // screen asked the server using the Filter sheet's own site pick alone. The
  // sheet's explicit pick still wins when both are set - it is the narrower,
  // more deliberate choice - and the header's site is what the query now falls
  // back to, so choosing "Reception" up top and touching nothing else actually
  // narrows the queue instead of being silently ignored.
  const { scope } = useScope();
  const scopedSiteId = shared ? shared.siteId : (windowed ? params?.siteId : undefined) ?? filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);

  const state = useAlerts({ ...toAlertQuery(filters), cameraId, ...rawQuery }, scopedSiteId);

  // Coming back from the alert detail has to show what happened there: an alert
  // acknowledged behind this screen still read "New" until the whole tab was
  // left and re-entered. `refresh` updates every page already loaded in place
  // - `reload` is deliberately left for pull-to-refresh, which collapses the
  // queue back to page one; using it here used to throw away every "Show
  // older" press the owner had made just by opening one alert and going back.
  //
  // The callback is deliberately identity-stable. useFocusEffect re-subscribes
  // whenever its callback changes, and `state.refresh` changes with the page,
  // so a fresh identity on every "Show older" press would re-run this effect
  // for no reason while the screen was never actually left.
  const refreshRef = useRef(state.refresh);
  refreshRef.current = state.refresh;
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      // The first focus is the mount, which has already fetched.
      if (focusedOnce.current) refreshRef.current();
      else focusedOnce.current = true;
    }, []),
  );

  // The category rail and the headline critical count both read a place-only
  // scope (alertFilters.ts's own note on toCategoryFacetQuery), so one request
  // serves both: the response's bySeverity is the unfiltered-by-category count
  // the critical headline needs, and its byCategory drives the category rail.
  // Same fallback as the list query above: the rails must count the site the
  // owner is actually looking at, or a chosen site would narrow the cards but
  // leave the chip counts describing every site.
  const placeFacets = useAlertFacets({ ...toCategoryFacetQuery(filters), cameraId, ...rawQuery }, scopedSiteId);
  // The severity rail alone follows the chosen category. With no category
  // chosen that is the same request as placeFacets, so it is skipped and
  // placeFacets is reused rather than asking the server twice for one answer.
  const categoryScoped = filters.category !== null;
  const severityFacets = useAlertFacets(
    { ...toSeverityFacetQuery(filters), cameraId, ...rawQuery },
    scopedSiteId,
    categoryScoped,
  );

  const categoryChips = buildCategoryChips(placeFacets, filters.category, t);
  const severityChips = buildSeverityChips(
    categoryScoped ? severityFacets : placeFacets,
    filters.severity,
    t,
  );
  const criticalCount =
    buildSeverityChips(placeFacets, filters.severity).find((chip) => chip.key === 'critical')
      ?.count ?? null;

  const onOpenAlert = useCallback(
    (alert: ProjectedAlert) => navigation.navigate('AlertDetail', { alertId: alert.id, cameraOrigin: undefined, returnTab: undefined }),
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
        overviewSubtitle={criticalCount === null ? t('criticalEventsUnknown') : t('criticalEvents', { count: criticalCount })}
        searchValue={shared?.search}
        onSearchChange={shared?.setSearch}
        scopeSubtitle={windowed ? t('eventsRange', { from: windowQuery.from === undefined ? t('noStart') : new Date(windowQuery.from).toLocaleString(locale), to: windowQuery.to === undefined ? t('noEnd') : new Date(windowQuery.to).toLocaleString(locale) }) : t('eventsAllTime')}
        onViewIncidents={onViewIncidents}
        cameraScope={
          cameraId
            ? {
                label: services.names.camera.get(cameraId),
                onClear: () => navigation.setParams({ cameraId: undefined }),
              }
            : undefined
        }
        categoryChips={categoryChips}
        criticalCount={criticalCount}
        filterActive={hasAlertFilters(filters)}
        hasMore={state.hasMore}
        onLoadMore={state.loadMore}
        onOpenAlert={onOpenAlert}
        onOpenFilter={() => setFilterOpen(true)}
        onRetry={state.reload}
        state={state}
      />
      <AlertFilterSheet
        categoryChips={categoryChips}
        severityChips={severityChips}
        filters={filters}
        onApplyWithIntent={shared?.applyPlaceFilters ? (next, intent) => { shared.applyPlaceFilters!(next, intent); setFilterOpen(false); } : undefined}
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

function AlertsListRoute({ navigation, route }: {
  navigation: { navigate: (screen: 'AlertDetail' | 'IncidentDetail', params: { alertId: string } | { incidentId: string }) => void; setParams: (params: NonNullable<AlertsStackParamList['AlertsList']>) => void; goBack: () => void; getParent?: () => { navigate: (name: string) => void } | undefined };
  route: { params?: AlertsStackParamList['AlertsList'] };
}) {
  const { t } = useTranslation('alerts');
  const params = route.params;
  const services = useServices();
  const { scope, setScope } = useScope();
  const [rawIntent, setRawIntent] = useState({ params, revision: 0, windowRevision: 0 });
  const incomingWindow = params?.entryRevision !== rawIntent.params?.entryRevision || params !== rawIntent.params && typeof params?.from === 'number' && typeof params?.to === 'number' && params?.view !== 'events' && rawIntent.params?.view !== 'events' && !(rawIntent.params?.siteId && !params.siteId) && !(rawIntent.params?.cameraId && !params.cameraId);
  const windowRevision = rawIntent.windowRevision + (incomingWindow ? 1 : 0);
  const baseSiteId = params?.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);
  const selectionKey = JSON.stringify([services.activeWorkspaceId, services.session.principalId, services.session.sessionId, baseSiteId, params?.from, params?.to, params?.timeBasis, params?.windowIntent, params?.status, params?.cameraId, windowRevision]);
  const [selection, setSelection] = useState<{ key: string; filters: AlertFilterState; search: string; siteOverride?: string | null }>({ key: selectionKey, filters: NO_ALERT_FILTERS, search: '' });
  const selected: typeof selection = selection.key === selectionKey ? selection : { key: selectionKey, filters: NO_ALERT_FILTERS, search: '' };
  if (selection.key !== selectionKey) setSelection(selected);
  const siteId = selected.siteOverride === undefined ? baseSiteId : selected.siteOverride ?? undefined;
  const filters = { ...selected.filters, siteId: siteId ?? null };
  const [searchQuery, setSearchQuery] = useState({ key: selectionKey, value: '' });
  useEffect(() => { const timer = setTimeout(() => setSearchQuery({ key: selectionKey, value: selected.search.trim() }), 300); return () => clearTimeout(timer); }, [selected.search, selectionKey]);
  const shared: SharedIncidentFilters = {
    filters, search: selected.search, querySearch: searchQuery.key === selectionKey ? searchQuery.value : '', siteId,
    setSearch: search => setSelection(current => ({ ...current, search })),
    applyPlaceFilters: (next, intent) => {
      if (intent === 'default') setSelection(current => ({ ...current, filters: next, siteOverride: undefined }));
      else shared.setFilters(current => ({ ...current, ...next }));
    },
    setFilters: update => setSelection(current => {
      const previous = { ...current.filters, siteId: siteId ?? null };
      const next = typeof update === 'function' ? update(previous) : update;
      return { ...current, filters: next.siteId === previous.siteId ? next : { ...next, zoneId: null }, ...(next.siteId === previous.siteId ? {} : { siteOverride: next.siteId }) };
    }),
  };
  // An incoming camera belongs to the entry's original site. Without an owner
  // relation for another site, drop it before that site's first child query.
  const cameraKey = JSON.stringify([params?.entryRevision, params?.cameraId]);
  const [cameraIntent, setCameraIntent] = useState({ key: cameraKey, siteId: baseSiteId, cleared: false });
  const effectiveCamera = cameraIntent.key !== cameraKey ? { key: cameraKey, siteId: baseSiteId, cleared: false } : !cameraIntent.cleared && cameraIntent.siteId !== siteId ? { ...cameraIntent, cleared: true } : cameraIntent;
  if (effectiveCamera !== cameraIntent) setCameraIntent(effectiveCamera);
  const effectiveCameraId = effectiveCamera.cleared ? undefined : params?.cameraId;
  const timezone = services.sites.find(site => site.id === siteId)?.timezone;
  const [, tick] = useState(0);
  const [heldWindow, setHeldWindow] = useState<IncidentWindow | undefined>(undefined);
  const window = resolveIncidentWindow({ ...params, requestKey: windowRevision }, siteId, timezone, new Date(), heldWindow);
  if (window && window !== heldWindow) setHeldWindow(window);
  useEffect(() => {
    if (window?.nextDayAt === undefined) return;
    const timer = setTimeout(() => tick(value => value + 1), Math.max(1, window.nextDayAt - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [window?.nextDayAt]);
  const effectiveParams = { ...params, from: window?.from, to: window?.to, siteId, cameraId: effectiveCameraId };

  if (params !== rawIntent.params) {
    const incomingRawWindow = params?.view === 'events' && (params.entryRevision !== rawIntent.params?.entryRevision || Boolean(params.siteId &&
      typeof params.from === 'number' && typeof params.to === 'number'));
    // Reset the whole raw list for a new explicit drilldown, never for site consumption or Back.
    setRawIntent({ params, revision: rawIntent.revision + (incomingRawWindow ? 1 : 0), windowRevision });
  }
  useEffect(() => {
    if (!params?.siteId) return;
    const site = services.sites.find(candidate => candidate.id === params.siteId);
    if (!site) return;
    if (scope.kind === 'site' && scope.siteId === site.id) {
      navigation.setParams({ siteId: undefined });
      return;
    }
    setScope({ kind: 'site', siteId: site.id, siteName: site.name });
  }, [params?.siteId, services.sites, scope, setScope, navigation]);
  // A new scope or incoming Home window starts a fresh filter/search intent.
  const intentKey = JSON.stringify([params?.siteId ?? (scope.kind === 'site' ? scope.siteId : null), params?.cameraId, params?.from, params?.to, params?.timeBasis, params?.status]);
  const onBack = useCallback(() => {
    const parent = navigation.getParent?.();
    if (params?.returnTab === 'Home' && parent) parent.navigate('Home');
    else navigation.goBack();
  }, [navigation, params?.returnTab]);
  useFocusEffect(useCallback(() => {
    if (params?.returnTab !== 'Home') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const parent = navigation.getParent?.();
      if (!parent) return false;
      parent.navigate('Home');
      return true;
    });
    return () => subscription.remove();
  }, [navigation, params?.returnTab]));
  if (!window) return <AppShell title={t('alertsTitle')} onBack={params?.returnTab ? onBack : undefined}><ErrorState title={t('todayUnavailable')} body={t('calendarFailed')} /></AppShell>;
  if (params?.view === 'events') return <RawAlertsListRoute key={rawIntent.revision} navigation={navigation} route={{ params: effectiveParams }} shared={shared} onViewIncidents={() => navigation.setParams({ view: 'incidents' })} />;
  return <IncidentListScreen key={intentKey} params={{ ...effectiveParams, view: 'incidents' }} shared={shared} onBack={params?.returnTab ? onBack : undefined}
    onOpenRaw={() => navigation.setParams({ view: 'events' })}
    onClearCamera={() => navigation.setParams({ cameraId: undefined })}
    onOpen={incidentId => navigation.navigate('IncidentDetail', { incidentId })} />;
}

// AlertDetailScreen keeps reading navigation and route itself - it deep-links
// across to the Live tab's CameraDetail, which needs the parent navigator. This
// wrapper only adds the one thing the screen cannot know on its own: where the
// evidence viewer lives in this stack.
function AlertDetailRoute({
  navigation,
  route,
}: {
  navigation: AlertDetailNavigation & {
    navigate: (screen: 'EvidenceViewer', params: AlertsStackParamList['EvidenceViewer']) => void;
  };
  route: { params: AlertDetailRouteParams };
}) {
  useFocusEffect(useCallback(() => {
    if (route.params.returnTab !== 'Home' && !route.params.cameraOrigin) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const parent = navigation.getParent?.();
      if (!parent) return false;
      returnFromAlertDetail(navigation, route.params);
      return true;
    });
    return () => subscription.remove();
  }, [navigation, route.params]));
  return (
    <AlertDetailScreen
      key={route.params.alertId}
      navigation={navigation}
      onOpenEvidence={({ alertId }) => navigation.navigate('EvidenceViewer', { alertId })}
      route={route}
    />
  );
}

function IncidentDetailRoute({ navigation, route }: {
  navigation: { goBack: () => void; getParent: () => { navigate: (name: string) => void } | undefined;
    navigate: (screen: 'AlertDetail', params: AlertDetailRouteParams) => void };
  route: { params: AlertsStackParamList['IncidentDetail'] };
}) {
  const onBack = useCallback(() => {
    const parent = navigation.getParent();
    if (route.params.returnTab === 'Home' && parent) parent.navigate('Home');
    else navigation.goBack();
  }, [navigation, route.params.returnTab]);
  useFocusEffect(useCallback(() => {
    if (route.params.returnTab !== 'Home') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [onBack, route.params.returnTab]));
  return <IncidentDetailScreen incidentId={route.params.incidentId} onBack={onBack}
    onOpenEvent={alertId => navigation.navigate('AlertDetail', { alertId, cameraOrigin: undefined, returnTab: undefined })} />;
}

function EvidenceViewerRoute({
  navigation,
  route,
}: {
  navigation: { goBack: () => void };
  route: { params: AlertsStackParamList['EvidenceViewer'] };
}) {
  const { t } = useTranslation('alerts');
  const services = useServices();
  const { scopeGeneration } = useScope();
  const visible = useVisibleAlertScreen();
  const alertId = route.params.alertId;
  const load = useCallback(async (): Promise<LoaderResult<EvidenceViewerAlert | null>> => {
    if (!visible || !alertId) return { ok: true, data: null };
    const result = await services.api.getAlertDetail(services.session, alertId);
    if (!result.ok) return result;
    const model = projectAlertDetail(services.names, result.data.alert);
    return { ok: true, data: model?.id === alertId ? toEvidence(model) : null };
  }, [alertId, scopeGeneration, services, visible]);
  const resource = useResource(load, { isEmpty: evidence => evidence === null });
  if (!visible) return null;
  const evidence = resource.status === 'ready' && !resource.refreshing ? resource.data : null;
  if (evidence) return (
    <EvidenceViewerScreen
      key={alertId}
      evidence={evidence}
      onClose={navigation.goBack}
      onReauthenticate={services.onRequestReauth}
    />
  );
  return <AppShell title={t('evidenceTitle')} onBack={navigation.goBack}>
    <ResourceBoundary state={resource} onRetry={resource.reload} onReauthenticate={services.onRequestReauth}
      emptyTitle={t('noEvidence')} emptyBody={t('outsideScope')}>{() => null}</ResourceBoundary>
  </AppShell>;
}

// A DEFAULT export taking no props. AlertsTab re-exports this, and a
// named-only export would make that re-export undefined - the tab would stay a
// placeholder with every test still green.
export default function AlertsNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AlertsList" component={AlertsListRoute} />
      <Stack.Screen name="AlertDetail" component={AlertDetailRoute} />
      <Stack.Screen name="IncidentDetail" component={IncidentDetailRoute} />
      {/* Design screen D3. It was fully built and mounted by nothing, so the
          evidence for an alert was unreachable from anywhere in the app. */}
      <Stack.Screen name="EvidenceViewer" component={EvidenceViewerRoute} />
    </Stack.Navigator>
  );
}
