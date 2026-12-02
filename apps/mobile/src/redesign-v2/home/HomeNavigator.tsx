// apps/mobile/src/redesign-v2/home/HomeNavigator.tsx
//
// Wires the three already-built Home screens into one stack and loads the
// data they share. Portfolio Home, Site Overview and Attention Centre were
// written, tested and committed with nothing that mounted them - the Home
// tab still rendered its placeholder. This file is that connection.
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { useServices } from '../state/ServicesContext';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { resolveResourceState, statusForError, type ResourceState } from '../state/resourceState';
import { loadActiveIncidentPages, HOME_INCIDENT_PAGE_SIZE } from './activeIncidents';
import { AttentionCentreScreen } from './AttentionCentreScreen';
import type { AttentionItem, AttentionTarget } from './attentionRanking';
import { BusinessOverviewScreen } from './BusinessOverviewScreen';
import { projectHome, hasCompleteCameraInventory, projectScopedSiteCameraFacts, type SiteCameraFacts, type HomeModel, type SiteSummary } from './homeProjection';
import { PortfolioHomeScreen } from './PortfolioHomeScreen';
import { buildNameMaps } from '../state/records';
import { SiteOverviewScreen } from './SiteOverviewScreen';
import { navigateToTabScreen } from '../navigation/crossTabNavigation';
import { siteIncidentDay, todayIncidentWindow } from './incidentDay';
export { siteIncidentDay, todayIncidentWindow } from './incidentDay';

import { ALL_SITES, useScope } from '../state/ScopeContext';

// This tab's own pushed-screen param list, matching the pattern every other
// tab's own Navigator uses (see MoreNavigator.tsx).
export type HomeStackParamList = {
  PortfolioHome: undefined;
  BusinessOverview: undefined;
  SiteOverview: { site: SiteSummary };
  AttentionCentre: undefined;
};

const Stack = createNativeStackNavigator<HomeStackParamList>();

// An email address is not a name. `accountLabel` falls back to the signed-in
// address when the server sends no display name (RedesignV2App.tsx:208), and
// "Good evening, kgf-studio-admin@veyviz.com" breaks the design system's own
// language rule on the largest line of the screen. Greet without a name rather
// than with an address.
function firstNameFrom(label: string | null | undefined): string | null {
  const trimmed = (label ?? '').trim();
  if (!trimmed || trimmed.includes('@')) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function greetingForNow(name: string | null, t: TFunction<'home'>): string {
  const hour = new Date().getHours();
  const timeGreeting = t(hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening');
  return name ? t('greetingName', { greeting: timeGreeting, name }) : timeGreeting;
}

// The design greets a person ("Good evening, Rajan"), and the only field that
// carries one is `CanonicalAccess.displayName` from GET /api/mobile/v1/me
// (canonicalModels.ts:11) - the gateway fills it from the caller's own token.
// It is optional and older gateways omit it, so this resolves to null and the
// greeting drops the name rather than substituting the sign-in address.
// `accountLabel` is only consulted when it is already a human name, which is
// what the same field makes it on a current gateway.
function useOwnerFirstName(): string | null {
  const services = useServices();
  const [name, setName] = useState<string | null>(() => firstNameFrom(services.accountLabel));

  useEffect(() => {
    let live = true;
    void services.api.me(services.session).then((result) => {
      if (live && result.ok) {
        const resolved = firstNameFrom(result.data.displayName);
        if (resolved) setName(resolved);
      }
    });
    return () => {
      live = false;
    };
    // The effect reads the API and the session, nothing else. Depending on the whole
    // `services` object refetched /me on every re-render of the app shell, because
    // RedesignV2App rebuilds that object as a fresh literal each time it renders.
  }, [services.api, services.session]);

  return name;
}

// The bell's dot is presence, not a count, so one page of the newest
// notifications answers it. Deliberately not part of Home's own load: a slow or
// failing notifications call must not degrade the portfolio behind it, and an
// unknown answer shows no dot rather than claiming there is nothing new.
//
// ponytail: ceiling is the newest 25 rows - `listNotifications` takes only
// `cursor` and `limit` (veyvizPorts.ts:789-796), with no unread filter. If the
// dot ever has to survive 25 read notifications arriving on top of an unread
// one, the filter has to exist server-side first.
function useUnreadNotifications(): boolean {
  const services = useServices();
  const [unread, setUnread] = useState(false);

  useEffect(() => {
    let live = true;
    void services.api.listNotifications(services.session, { limit: 25 }).then((result) => {
      if (live && result.ok) setUnread(result.data.some((row) => row.read === false));
    });
    return () => {
      live = false;
    };
    // Same narrowing as useOwnerFirstName: the bell's dot was re-read from the server
    // on every re-render of the shell, which is a request per keystroke elsewhere.
  }, [services.api, services.session]);

  return unread;
}

function useSiteIncidentDay(timezone?: string) {
  const [, tick] = useState(0);
  const day = siteIncidentDay(new Date(), timezone);
  const from = day?.from;
  const nextDayAt = day?.nextDayAt;
  useEffect(() => {
    if (nextDayAt === undefined) return;
    const timer = setTimeout(() => tick((value) => value + 1), Math.max(1, nextDayAt - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [from, nextDayAt, timezone]);
  return from;
}
function useIncidentDay() {
  const [day, setDay] = useState(() => todayIncidentWindow().from);
  useEffect(() => {
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setDay(todayIncidentWindow().from), next.getTime() - Date.now() + 1);
    return () => clearTimeout(timer);
  }, [day]);
  return day;
}

// Whether Home has anything at all to draw. One model feeds all four screens in this
// stack and each wraps it in its own ResourceBoundary, so this single answer decides
// whether four screens render their content or the "nothing here" copy instead - and an
// empty state returns before the render prop is ever called, so everything the model
// still holds goes with it.
//
// It deliberately does NOT ask `sites.length === 0`, which is what it used to ask.
// `model.sites` is the list AFTER homeProjection drops every site it could not put a
// human name to (homeProjection.ts:151-153) - a drop that is correct, because the
// alternative is printing an identifier at the owner. So for a business whose sites
// arrive nameless, that array is empty while the business itself plainly is not: five
// cameras reporting, seventy-eight alerts open, an attention list built from both with
// no dependence on sites at all. Home answered that with "Nothing to show yet", and
// suppressed the "Sites could not be loaded" warning - the one line that would have
// explained the blank - because that warning lives inside the same boundary.
//
// Emptiness may only be claimed when there is genuinely nothing, which means every
// piece of content the four screens draw has to be absent: the sites they list, the
// count of sites they were told exist (including the nameless ones), the cameras and
// alerts their tiles report, and the attention feed. An unreadable source counts as
// content too - it is not an absence of trouble, it is not having looked, and the
// screen has a sentence that says exactly that.
function hasSomethingToShow(model: HomeModel): boolean {
  return (
    model.sites.length > 0 ||
    model.attention.length > 0 ||
    model.unavailable.length > 0 ||
    (model.siteCount ?? 0) > 0 ||
    (model.camerasTotal ?? 0) > 0 ||
    (model.activeIncidentTotal ?? model.openAlerts ?? 0) > 0 ||
    (model.incidentsToday ?? 0) > 0
  );
}

function useHomeModel(): ResourceState<HomeModel> & {
  refreshing: boolean;
  reload: () => void;
  cameraLoadEpoch: number;
} {
  const services = useServices();
  const incidentDay = useIncidentDay();
  const [cameraLoadEpoch, setCameraLoadEpoch] = useState(0);
  const usedInitialInventory = useRef<typeof services.initialWorkspaceInventory>(undefined);

  const { api, session, activeWorkspaceId, initialWorkspaceInventory } = services;
  const inventoryLoader = useCallback(async () => {
    setCameraLoadEpoch((epoch) => epoch + 1);
    const snapshot = initialWorkspaceInventory;
    const initial = snapshot && usedInitialInventory.current !== snapshot && Date.now() - snapshot.receivedAt < 5000
      ? snapshot : undefined;
    usedInitialInventory.current = snapshot;
    const [sites, zones, cameras] = await Promise.all([
      initial?.sites.ok ? initial.sites : api.listSites(session),
      initial?.zones.ok ? initial.zones : api.listZones(session),
      initial?.cameras.ok && !initial.cameras.meta?.liveStatusUnavailable ? initial.cameras : api.getCameras(session, undefined),
    ]);
    if (!sites.ok) return sites;
    return { ok: true as const, data: { sites, zones, cameras } };
  }, [api, session, activeWorkspaceId, initialWorkspaceInventory]);

  const activeLoader = useCallback(async () => {
    const result = await loadActiveIncidentPages(page => api.listIncidents(session, { status: 'active', page, limit: HOME_INCIDENT_PAGE_SIZE }));
    if (result.error) {
      const status = statusForError(result.error);
      if (status === 'denied' || status === 'reauthenticate' || status === 'terms') {
        return { ok: false as const, error: result.error };
      }
    }
    return { ok: true as const, data: result };
  }, [api, session, activeWorkspaceId]);

  const todayLoader = useCallback(async () => {
    const window = todayIncidentWindow();
    const result = await api.getAlertAggregate(session, undefined, { view: 'incidents', ...window });
    if (!result.ok) return result;
    return { ok: true as const, data: { result: result.data, window } };
  }, [api, session, activeWorkspaceId, incidentDay]);

  // All three reads cover the whole workspace. A slow inventory must not hide current incidents.
  const inventory = useResource(inventoryLoader);
  const active = useResource(activeLoader);
  const today = useResource(todayLoader);
  const reloadInventory = inventory.reload;
  const reloadActive = active.reload;
  const reloadToday = today.reload;
  const reload = useCallback(() => {
    reloadInventory();
    reloadActive();
    reloadToday();
  }, [reloadInventory, reloadActive, reloadToday]);
  const sections = [inventory, active, today];
  const refreshing = sections.some(section => section.refreshing);
  const refused = sections.find(section => ['denied', 'reauthenticate', 'terms', 'offline'].includes(section.status));
  const hasData = sections.some(section => section.data !== null);
  if (refused || !hasData) {
    const section = refused ?? sections.find(section => section.status === 'loading') ?? inventory;
    return { status: section.status, error: section.error, data: null, truncated: null, refreshing, reload, cameraLoadEpoch };
  }

  const failed: string[] = [];
  const inventoryData = inventory.data;
  const activeData = active.data;
  const todayData = today.data;
  const sites = inventoryData?.sites.data ?? [];
  const camerasResult = inventoryData?.cameras;
  const zonesResult = inventoryData?.zones;
  const cameras = camerasResult?.ok ? camerasResult.data : (failed.push('cameras'), []);
  if (!inventoryData) failed.push('sites');
  if (camerasResult?.ok && camerasResult.meta?.liveStatusUnavailable) failed.push('camera status');
  if (!activeData || activeData.failed) failed.push('active incidents');
  const completeToday = todayData?.result.completeness === 'complete' ? todayData.result : null;
  const incidentCountState = completeToday ? 'complete' : todayData ? 'incomplete' : 'error';
  if (!completeToday) failed.push('incident totals today');
  const capped = {
    sites: sites.length >= PAGE_LIMIT,
    cameras: camerasResult?.ok && hasCompleteCameraInventory(camerasResult.meta ?? {}, cameras.length)
      ? false : cameras.length >= PAGE_LIMIT,
    alerts: activeData?.complete !== true,
  };

  const model = projectHome({
    names: buildNameMaps({ cameras, sites, zones: zonesResult?.ok ? zonesResult.data : [] }),
    sites,
    cameras,
    alerts: [],
    alertAggregate: null,
    activeIncidents: activeData?.rows ?? [],
    activeIncidentTotal: activeData?.total ?? null,
    activeIncidentsComplete: activeData?.complete === true,
    failed,
    capped,
    incidentsToday: completeToday?.total ?? null,
    incidentCountState,
    incidentCountRetryable: today.error?.retryable === true,
    openIncidentsToday: completeToday?.openTotal ?? null,
    incidentWindow: todayData?.window,
    cameraInventoryComplete: camerasResult?.ok && camerasResult.meta?.completeness === 'complete',
    cameraInventoryTotal: camerasResult?.ok && Number.isSafeInteger(camerasResult.meta?.total) && Number(camerasResult.meta?.total) >= 0
      ? Number(camerasResult.meta.total) : null,
  });
  // Pending sections supply unknowns until they settle. Only failed reads belong in the warning.
  model.unavailable = model.unavailable.filter(source =>
    !((inventory.status === 'loading' && (source === 'sites' || source === 'cameras')) ||
      (active.status === 'loading' && source === 'active incidents') ||
      (today.status === 'loading' && source === 'incident totals today')));
  const stale = sections.some(section => section.stale === true);
  const truncation = capped.sites || capped.cameras
    ? { shown: capped.cameras ? cameras.length : sites.length, capped: true } : undefined;
  const projected = resolveResourceState({
    result: { ok: true, data: model },
    isEmpty: data => !refreshing && !hasSomethingToShow(data),
    isStale: stale,
    truncation,
  });
  return { ...projected, refreshing, reload, cameraLoadEpoch };
}

// Alerts and cameras are owned by other tabs' stacks, not this one, and
// those stacks are not typed here - see routes.ts's own note on this exact
// cross-tab shape (R7 Step 2). This mirrors NotificationsScreen's own
// untyped parent.navigate call.
// Typed loosely to `getParent()` only: PortfolioHome, SiteOverview and
// AttentionCentre each have a differently-parameterised
// NativeStackNavigationProp<HomeStackParamList, RouteName>, and every one of
// them exposes this.
type NavigatesAcrossTabs = { getParent: () => unknown };

function openCrossTab(
  navigation: NavigatesAcrossTabs,
  tab: string,
  screen: string,
  params: Record<string, string>,
) {
  navigateToTabScreen(navigation, tab, screen, params);
}

function openAttentionTarget(navigation: NavigatesAcrossTabs, target: AttentionTarget | null) {
  // AttentionCard is always pressable, but a card with no target has no
  // honest destination, so pressing it does nothing rather than guessing.
  if (!target) return;
  if (target.screen === 'IncidentDetail') {
    openCrossTab(navigation, 'Alerts', 'IncidentDetail', { incidentId: target.incidentId, returnTab: 'Home' });
  } else if (target.screen === 'AlertDetail') {
    openCrossTab(navigation, 'Alerts', 'AlertDetail', { alertId: target.alertId, returnTab: 'Home' });
  } else {
    openCrossTab(navigation, 'Live', 'CameraDetail', { cameraId: target.cameraId, returnTab: 'Home' });
  }
}

function SiteOverviewRoute({ navigation, route, model, cameraAuthority, onCameraFacts }: NativeStackScreenProps<HomeStackParamList, 'SiteOverview'> & {
  model: ReturnType<typeof useHomeModel>;
  cameraAuthority: object;
  onCameraFacts: (siteId: string, facts: SiteCameraFacts | null) => void;
}) {
  const services = useServices();
  const { setScope } = useScope();
  const siteId = route.params.site.id;
  const rawSite = model.data?.sites.find((entry) => entry.id === siteId);
  const site = rawSite ?? route.params.site;
  // Presentation facts must not make their own scoped loader ineligible.
  const needsScopedCameras = rawSite?.camerasTotal === null;
  const cameraLoader = useCallback(async (): Promise<LoaderResult<SiteCameraFacts | null>> => {
    if (!needsScopedCameras || model.refreshing) return { ok: true, data: null };
    const result = await services.api.getCameras(services.session, siteId);
    if (!result.ok) return result;
    const facts = projectScopedSiteCameraFacts(siteId, result.data, result.meta ?? {});
    if (!facts) return { ok: false, error: { code: 'MOBILE_INVALID_SITE_CAMERA_INVENTORY', message: 'Site camera inventory could not be confirmed.', retryable: true } };
    return { ok: true, data: facts, ...(facts.camerasTotal === null ? { truncation: { shown: facts.cameras.length, capped: true } } : {}) };
  }, [services.api, services.session, services.activeWorkspaceId, siteId, needsScopedCameras, cameraAuthority, model.refreshing]);
  // Loader identity is the session/workspace/site epoch, including when account data stays mounted.
  const cameraInventory = useResource(cameraLoader);
  useEffect(() => {
    const confirmed = needsScopedCameras && !model.refreshing && !cameraInventory.refreshing &&
      cameraInventory.status === 'ready' && !cameraInventory.stale && cameraInventory.data !== null && cameraInventory.data.camerasTotal !== null;
    onCameraFacts(siteId, confirmed ? cameraInventory.data : null);
  }, [siteId, needsScopedCameras, model.refreshing, cameraInventory.status, cameraInventory.stale, cameraInventory.refreshing, cameraInventory.data, onCameraFacts]);
  const incidentDay = useSiteIncidentDay(site.timezone);
  const loader = useCallback(async (): Promise<LoaderResult<{ total: number | null; openTotal: number | null; countState?: 'incomplete'; window: { from: number; to: number } }>> => {
    const day = siteIncidentDay(new Date(), site.timezone);
    if (!day) return { ok: false, error: { code: 'MOBILE_SITE_DAY_UNAVAILABLE', message: 'Site incident totals today could not be confirmed.', retryable: true } };
    const window = { from: day.from, to: day.to };
    const result = await services.api.getAlertAggregate(services.session, siteId, { view: 'incidents', ...window });
    if (!result.ok) return result;
    if (result.data.completeness !== 'complete') {
      return { ok: true, data: { total: null, openTotal: null, countState: 'incomplete', window } };
    }
    if (!Number.isSafeInteger(result.data?.total) || result.data.total < 0) {
      return { ok: false, error: { code: 'MOBILE_INVALID_ALERT_AGGREGATE', message: 'Site incident totals today could not be confirmed.', retryable: true } };
    }
    return { ok: true, data: { total: result.data.total, openTotal: result.data.openTotal ?? null, window } };
  }, [services.api, services.session, services.activeWorkspaceId, siteId, site.timezone, incidentDay]);
  // Loader identity includes the current session and site; useResource drops older questions.
  const incidents = useResource(loader);
  const retry = () => { model.reload(); incidents.reload(); };
  return (
    <SiteOverviewScreen
      onBack={() => navigation.goBack()}
      onOpenAttention={(item) => {
        setScope({ kind: 'site', siteId, siteName: route.params.site.name });
        openAttentionTarget(navigation, item.target);
      }}
      onOpenCamera={(cameraId) => {
        setScope({ kind: 'site', siteId, siteName: route.params.site.name });
        navigateToTabScreen(navigation, 'Live', 'CameraDetail', { cameraId, returnTab: 'Home' });
      }}
      onOpenLive={(site) => {
        setScope({ kind: 'site', siteId: site.id, siteName: site.name });
        navigateToTabScreen(navigation, 'Live', 'LiveGrid', { siteId: site.id });
      }}
      onOpenOnlineCameras={(site) => {
        setScope({ kind: 'site', siteId: site.id, siteName: site.name });
        navigateToTabScreen(navigation, 'Live', 'LiveGrid', { siteId: site.id, cameraHealth: 'online' });
      }}
      onOpenIncidents={(openOnly) => {
        const day = siteIncidentDay(new Date(), site.timezone);
        if (!day) return;
        const window = incidents.data?.window.from === day.from ? incidents.data.window : { from: day.from, to: day.to };
        setScope({ kind: 'site', siteId: route.params.site.id, siteName: route.params.site.name });
        navigateToTabScreen(navigation, 'Alerts', 'AlertsList', {
          view: 'incidents', windowIntent: 'today', ...window, siteId, timeBasis: 'detection_event_time',
          ...(openOnly ? { status: 'active' } : {}), returnTab: 'Home',
        });
      }}
      onOpenRecordings={(site) => {
        setScope({ kind: 'site', siteId: site.id, siteName: site.name });
        navigateToTabScreen(navigation, 'More', 'Recordings', { returnTab: 'Home' });
      }}
      onRetry={retry}
      onRetryIncidents={incidents.reload}
      site={site}
      state={model}
      incidentsState={incidents}
      cameraInventory={needsScopedCameras ? cameraInventory : undefined}
      onRetryCameraInventory={() => { onCameraFacts(siteId, null); cameraInventory.reload(); }}
    />
  );
}

export default function HomeNavigator() {
  const services = useServices();
  const rawModel = useHomeModel();
  const cameraAuthority = useMemo(() => ({}), [services.api, services.session, services.activeWorkspaceId, rawModel.cameraLoadEpoch]);
  const currentCameraAuthority = useRef(cameraAuthority);
  currentCameraAuthority.current = cameraAuthority;
  const [cameraFacts, setCameraFacts] = useState<{ authority: object; sites: Record<string, SiteCameraFacts> } | null>(null);
  const onCameraFacts = useCallback((siteId: string, facts: SiteCameraFacts | null) => {
    if (currentCameraAuthority.current !== cameraAuthority) return;
    setCameraFacts((previous) => {
      if (currentCameraAuthority.current !== cameraAuthority) return previous;
      const sites = previous?.authority === cameraAuthority ? previous.sites : {};
      if (sites[siteId] === facts || (!facts && !sites[siteId])) return previous;
      const next = { ...sites };
      if (facts) next[siteId] = facts;
      else delete next[siteId];
      return { authority: cameraAuthority, sites: next };
    });
  }, [cameraAuthority]);
  const currentFacts = !rawModel.refreshing && !rawModel.stale &&
    (rawModel.status === 'ready' || rawModel.status === 'partial') && cameraFacts?.authority === cameraAuthority
    ? cameraFacts.sites : undefined;
  // Only site camera presentation is refined; portfolio totals, incidents and tone stay raw.
  const model = { ...rawModel, data: rawModel.data ? {
    ...rawModel.data,
    sites: rawModel.data.sites.map((site) => site.camerasTotal === null && currentFacts?.[site.id]
      ? { ...site, ...currentFacts[site.id] } : site),
  } : null };
  const { setScope } = useScope();
  const { t } = useTranslation('home');
  const greeting = greetingForNow(useOwnerFirstName(), t);
  const hasUnreadNotifications = useUnreadNotifications();
  const openSite = (navigation: { navigate: (name: 'SiteOverview', params: { site: SiteSummary }) => void }, site: SiteSummary) => {
    setScope({ kind: 'site', siteId: site.id, siteName: site.name });
    navigation.navigate('SiteOverview', { site: rawModel.data?.sites.find((entry) => entry.id === site.id) ?? site });
  };
  const openPortfolioCameras = (navigation: NavigatesAcrossTabs) => {
    setScope(ALL_SITES);
    navigateToTabScreen(navigation, 'Live', 'LiveGrid', { cameraHealth: 'online' });
  };
  const openPortfolioAlerts = (navigation: NavigatesAcrossTabs) => {
    setScope(ALL_SITES);
    navigateToTabScreen(navigation, 'Alerts', 'AlertsList', { view: 'incidents', status: 'active', returnTab: 'Home' });
  };
  const openPortfolioIncidents = (navigation: NavigatesAcrossTabs, openOnly: boolean) => {
    setScope(ALL_SITES);
    navigateToTabScreen(navigation, 'Alerts', 'AlertsList', {
      view: 'incidents', windowIntent: 'today', ...(model.data?.incidentWindow ?? todayIncidentWindow()),
      timeBasis: 'detection_event_time', ...(openOnly ? { status: 'active' } : {}), returnTab: 'Home',
    });
  };

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="PortfolioHome">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'PortfolioHome'>) => (
          <PortfolioHomeScreen
            greeting={greeting}
            hasUnreadNotifications={hasUnreadNotifications}
            onOpenAlerts={() => openPortfolioAlerts(navigation)}
            onOpenAttention={(item: AttentionItem) => openAttentionTarget(navigation, item.target)}
            onOpenAttentionCentre={() => navigation.navigate('AttentionCentre')}
            // The workspace badge is the design's `openSwitcher` (prototype 212). With
            // one business there is nothing to switch to, so it opens that business
            // instead of a picker that can only re-pick what is already picked.
            onOpenBusiness={() => navigation.navigate('BusinessOverview')}
            onOpenCameras={() => openPortfolioCameras(navigation)}
            onOpenIncidents={(openOnly) => openPortfolioIncidents(navigation, openOnly)}
            onOpenNotifications={() => openCrossTab(navigation, 'More', 'Notifications', {})}
            // The design's eighth Home section is quick access to Insights and Reports.
            // Insights is the header button; Reports had no way in from Home at all.
            onOpenReports={() => openCrossTab(navigation, 'More', 'Reports', {})}
            onOpenSite={(site: SiteSummary) => openSite(navigation, site)}
            onRetry={model.reload}
            state={model}
          />
        )}
      </Stack.Screen>
      <Stack.Screen name="BusinessOverview">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'BusinessOverview'>) => (
          <BusinessOverviewScreen
            onBack={() => navigation.goBack()}
            onOpenSite={(site: SiteSummary) => openSite(navigation, site)}
            onOpenCameras={() => openPortfolioCameras(navigation)}
            onOpenIncidents={(openOnly) => openPortfolioIncidents(navigation, openOnly)}
            onRetry={model.reload}
            state={model}
          />
        )}
      </Stack.Screen>
      <Stack.Screen name="SiteOverview">
        {({ navigation, route }: NativeStackScreenProps<HomeStackParamList, 'SiteOverview'>) => (
          <SiteOverviewRoute navigation={navigation} route={route} model={rawModel} cameraAuthority={cameraAuthority} onCameraFacts={onCameraFacts} />
        )}
      </Stack.Screen>
      <Stack.Screen name="AttentionCentre">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'AttentionCentre'>) => (
          <AttentionCentreScreen
            onBack={() => navigation.goBack()}
            onOpenAlerts={() => openPortfolioAlerts(navigation)}
            onOpenAttention={(item: AttentionItem) => openAttentionTarget(navigation, item.target)}
            onRetry={model.reload}
            state={model}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
