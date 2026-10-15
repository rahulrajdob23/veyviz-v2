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

// The unresolved statuses, named. `status=open` was sent here once and matched nothing,
// because the vocabulary is 'new' | 'ack' | 'closed' (libs/shared/src/domain/alert.ts:48)
// and there is no 'open' - which is how a tenant holding 78 alerts read as having none.
// A comma list is not a second guess: the wire contract admits up to eight comma-joined
// values (MobileAlertFilterListSchema) and the alerts service splits on the comma into a
// Mongo `$in`. Asking unfiltered instead is what actually breaks, and quietly: a page
// holds fifty rows newest-first, so a tenant with thousands of closed alerts would fill
// all fifty with resolved ones and Home would show an empty attention list under a
// headline saying three things need attention.
//
// The rollup is asked the same question, and that is what brings the red "77 urgent"
// badge back. The rollup reports statuses and severities as two independent tallies with
// no cross-tab, so an unfiltered rollup's "77 high" silently included alerts already
// closed; the projection could not tell the two apart and withheld the badge outright
// from the moment a tenant closed their first alert (homeProjection.ts:242-247). Asking
// the server for the population the badge is about makes the severities answer for that
// population, and the guard simply stops firing.
const OPEN_ALERT_STATUSES = { status: 'new,ack' };

// One page holds fifty alerts and this tenant has seventy-eight open, so Home used to
// reason about the newest fifty and hedge everywhere else: every site's "needs attention"
// count was withheld rather than stated, and "See everything needing attention" opened a
// screen that stopped at fifty of seventy-eight with nothing on it saying so. The rollup
// already knows the real total, so the pages after the first are asked for all at once -
// the whole open set costs one extra round trip, not one round trip per page.
//
// ponytail: ceiling is four pages. A business holding more than two hundred open alerts
// is back to reading a prefix; `capped.alerts` stays true there, so every count Home
// cannot stand behind is still withheld rather than guessed.
const MAX_ALERT_PAGES = 4;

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
    (model.openAlerts ?? 0) > 0 ||
    (model.incidentsToday ?? 0) > 0
  );
}

function useHomeModel() {
  const services = useServices();
  const incidentDay = useIncidentDay();
  const [cameraLoadEpoch, setCameraLoadEpoch] = useState(0);

  // Home answers for the whole business, always - it is the one screen a multi-site
  // owner can trust to add everything up. Live, Plates and Recordings read the site
  // the owner picked there (LiveNavigator.tsx:75, RecordingsScreen.tsx:20) because
  // each of those is about one place at a time; Home is the opposite kind of screen.
  // It used to read that same picked-elsewhere scope and narrow its own cameras,
  // alerts and site count to it, then show the result under a business-wide banner
  // ("Business", the tenant's own name, "Sites: 1") with nothing on screen saying it
  // had quietly answered a smaller question. Picking "Reception" on Live and coming
  // back to Home used to turn a six-site business into a one-site one everywhere Home
  // speaks. Home therefore never asks any of the calls below for a siteId.
  const askAbout = useCallback(
    (window: { from: number; to: number }) =>
      Promise.all([
        services.api.getCameras(services.session, undefined),
        services.api.getAlerts(services.session, undefined, 1, OPEN_ALERT_STATUSES),
        services.api.getAlertAggregate(services.session, undefined, OPEN_ALERT_STATUSES),
        services.api.getAlertAggregate(services.session, undefined, { view: 'incidents', ...window }),
      ]),
    [services.api, services.session, services.activeWorkspaceId, incidentDay],
  );

  const loader = useCallback(async (): Promise<LoaderResult<HomeModel>> => {
    // Scoped facts belong to this load, including refreshes that later fail.
    setCameraLoadEpoch((epoch) => epoch + 1);
    const incidentWindow = todayIncidentWindow();
    const [sitesResult, zonesResult, [camerasResult, alertsResult, aggregateResult, incidentsResult]] =
      await Promise.all([
        services.api.listSites(services.session),
        services.api.listZones(services.session),
        askAbout(incidentWindow),
      ]);

    // Sites are the backbone of Home - without them there is nothing to
    // project, so a failed sites fetch is the whole screen's failure.
    if (!sitesResult.ok) return { ok: false, error: sitesResult.error };
    if (!incidentsResult.ok && (incidentsResult.error.status === 401 || incidentsResult.error.status === 403)) {
      return { ok: false, error: incidentsResult.error };
    }

    const failed: string[] = [];
    const incidentCountState = incidentsResult.ok ? incidentsResult.data.completeness === 'complete' ? 'complete' : 'incomplete' : 'error';
    const incidentsToday = incidentsResult.ok && incidentsResult.data.completeness === 'complete'
      ? incidentsResult.data.total : (failed.push('incident totals today'), null);
    const cameras = camerasResult.ok ? camerasResult.data : (failed.push('cameras'), []);
    // The registry can succeed while the live health lookup behind it failed - the
    // port still returns the camera list (a name is better than nothing) but flags
    // that no camera's health was actually re-checked this load. Every registry
    // camera keeps whatever health it last carried (usually none), so without this a
    // site with no faults on record read as a site confirmed fault-free, when the
    // truth is nobody looked this time.
    if (
      camerasResult.ok &&
      camerasResult.meta?.liveStatusUnavailable &&
      !failed.includes('camera status')
    ) {
      failed.push('camera status');
    }
    // Copied, not aliased: the pages after the first are appended to this list, and the
    // array inside the API result is not this screen's to grow.
    const firstPage = alertsResult.ok ? [...alertsResult.data] : (failed.push('alerts'), []);
    const alertAggregate = aggregateResult.ok
      ? aggregateResult.data
      : (failed.push('alert totals'), null);
    // Zones only feed name resolution, never a top-level count or claim, so a
    // failed zone fetch degrades location labels rather than the model itself.
    const zones = zonesResult.ok ? zonesResult.data : [];

    // The rollup was asked the same status question as the list, so its total is the
    // number of open alerts and nothing else. Without it there is no way to know how
    // many pages exist, so one page is all Home reads - which is what it always did.
    const openTotal = alertAggregate?.total ?? null;
    const pagesHolding = openTotal === null ? 1 : Math.ceil(openTotal / PAGE_LIMIT);
    const remainingPages =
      firstPage.length >= PAGE_LIMIT ? Math.max(0, Math.min(pagesHolding, MAX_ALERT_PAGES) - 1) : 0;
    const laterPages = await Promise.all(
      Array.from({ length: remainingPages }, (_unused, index) =>
        services.api.getAlerts(services.session, undefined, index + 2, OPEN_ALERT_STATUSES),
      ),
    );
    for (const page of laterPages) {
      if (page.ok) firstPage.push(...page.data);
      // A page that did not answer leaves the set a prefix again, which is exactly what
      // `failed` already means to every count on this screen.
      else if (!failed.includes('alerts')) failed.push('alerts');
    }

    // Alerts arriving between the first request and the rest shift the window, so the
    // same alert can come back on two pages. Left in, it would be counted twice in its
    // site's total and drawn twice in the list under one key.
    const alerts = Array.from(
      new Map(firstPage.map((alert) => [alert.id, alert] as const)).values(),
    );

    // Every site the business has - cameras and alerts above were fetched unscoped
    // to match.
    const sites = sitesResult.data;

    const capped = {
      sites: sitesResult.data.length >= PAGE_LIMIT,
      cameras: camerasResult.ok && hasCompleteCameraInventory(camerasResult.meta ?? {}, cameras.length)
        ? false : cameras.length >= PAGE_LIMIT,
      // Fifty is the page size, never a count, so every per-site "N need attention" used
      // to be a share of page one presented as that site's total and was withheld for
      // it. Home may state those counts only when it is holding the whole open set, and
      // it knows it is holding the whole set when the rollup named a size and the pages
      // delivered exactly that many. Any other answer - more pages than could be read,
      // or a rollup and a list that disagree about how many there are - leaves the
      // counts withheld rather than stated from a prefix.
      alerts: openTotal === null ? alerts.length >= PAGE_LIMIT : alerts.length !== openTotal,
    };

    const model = projectHome({
      names: buildNameMaps({ cameras, sites: sitesResult.data, zones }),
      sites,
      cameras,
      alerts,
      alertAggregate,
      failed,
      capped,
      incidentsToday,
      incidentCountState,
      incidentCountRetryable: !incidentsResult.ok && incidentsResult.error.retryable,
      openIncidentsToday: incidentsResult.ok && incidentsResult.data.completeness === 'complete' ? incidentsResult.data.openTotal ?? null : null,
      incidentWindow,
      cameraInventoryComplete: camerasResult.ok && camerasResult.meta?.completeness === 'complete',
      cameraInventoryTotal: camerasResult.ok && Number.isSafeInteger(camerasResult.meta?.total) && Number(camerasResult.meta?.total) >= 0
        ? Number(camerasResult.meta.total) : null,
    });

    return {
      ok: true,
      data: model,
      // ponytail: "shown" reports whichever capped page produced the floor;
      // Home has no single paginated list, so this is the closest honest
      // count to show in the "more not loaded" banner.
      //
      // The alerts cap is deliberately not reported here. Now that the whole open set is
      // read, it is only true for a business holding more than two hundred open alerts,
      // and the banner would read "Showing 200 - more not loaded" over three attention
      // cards, which describes nothing the owner can see. That cap is already told
      // honestly where it matters: the per-site counts are withheld rather than stated.
      truncation:
        capped.sites || capped.cameras
          ? { shown: capped.cameras ? cameras.length : sitesResult.data.length, capped: true }
          : undefined,
    };
  }, [askAbout, services.api, services.session]);

  const resource = useResource<HomeModel>(loader, { isEmpty: (data) => !hasSomethingToShow(data) });
  return { ...resource, cameraLoadEpoch };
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
  if (target.screen === 'AlertDetail') {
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
    navigateToTabScreen(navigation, 'Alerts', 'AlertsList', { returnTab: 'Home' });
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
