// apps/mobile/src/redesign-v2/home/HomeNavigator.tsx
//
// Wires the three already-built Home screens into one stack and loads the
// data they share. Portfolio Home, Site Overview and Attention Centre were
// written, tested and committed with nothing that mounted them - the Home
// tab still rendered its placeholder. This file is that connection.
import React, { useCallback, useEffect, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { useServices } from '../state/ServicesContext';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { AttentionCentreScreen } from './AttentionCentreScreen';
import type { AttentionItem, AttentionTarget } from './attentionRanking';
import { BusinessOverviewScreen } from './BusinessOverviewScreen';
import { projectHome, type HomeModel, type SiteSummary } from './homeProjection';
import { PortfolioHomeScreen } from './PortfolioHomeScreen';
import { buildNameMaps } from './records';
import { SiteOverviewScreen } from './SiteOverviewScreen';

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

function greetingForNow(name: string | null): string {
  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return name ? `${timeGreeting}, ${name}` : timeGreeting;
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

function useHomeModel() {
  const services = useServices();

  const loader = useCallback(async (): Promise<LoaderResult<HomeModel>> => {
    const [sitesResult, camerasResult, zonesResult, alertsResult, aggregateResult] =
      await Promise.all([
        services.api.listSites(services.session),
        services.api.getCameras(services.session),
        services.api.listZones(services.session),
        // The unresolved statuses, named. `status=open` was sent here once and matched
        // nothing, because the vocabulary is 'new' | 'ack' | 'closed'
        // (libs/shared/src/domain/alert.ts:48) and there is no 'open' - which is how a
        // tenant holding 78 alerts read as having none. A comma list is not a second
        // guess: the wire contract admits up to eight comma-joined values
        // (MobileAlertFilterListSchema) and the alerts service splits on the comma into
        // a Mongo `$in`. Asking unfiltered instead is what actually breaks, and quietly:
        // this page holds fifty rows newest-first, so a tenant with thousands of closed
        // alerts would fill all fifty with resolved ones and Home would show an empty
        // attention list under a headline saying three things need attention.
        services.api.getAlerts(services.session, undefined, 1, { status: 'new,ack' }),
        services.api.getAlertAggregate(services.session),
      ]);

    // Sites are the backbone of Home - without them there is nothing to
    // project, so a failed sites fetch is the whole screen's failure.
    if (!sitesResult.ok) return { ok: false, error: sitesResult.error };

    const failed: string[] = [];
    const cameras = camerasResult.ok ? camerasResult.data : (failed.push('cameras'), []);
    const alerts = alertsResult.ok ? alertsResult.data : (failed.push('alerts'), []);
    const alertAggregate = aggregateResult.ok
      ? aggregateResult.data
      : (failed.push('alert totals'), null);
    // Zones only feed name resolution, never a top-level count or claim, so a
    // failed zone fetch degrades location labels rather than the model itself.
    const zones = zonesResult.ok ? zonesResult.data : [];

    const capped = {
      sites: sitesResult.data.length >= PAGE_LIMIT,
      cameras: cameras.length >= PAGE_LIMIT,
      // The alerts page has always been capped at fifty and nothing said so, so every
      // per-site "N need attention" was a share of page one presented as the site's
      // total. This tenant has 78 open alerts and the page holds 50 of them.
      alerts: alerts.length >= PAGE_LIMIT,
    };

    const model = projectHome({
      names: buildNameMaps({ cameras, sites: sitesResult.data, zones }),
      sites: sitesResult.data,
      cameras,
      alerts,
      alertAggregate,
      failed,
      capped,
    });

    return {
      ok: true,
      data: model,
      // ponytail: "shown" reports whichever capped page produced the floor;
      // Home has no single paginated list, so this is the closest honest
      // count to show in the "more not loaded" banner.
      //
      // The alerts cap is deliberately not reported here. It is true on every load for
      // any real tenant, and the banner would read "Showing 50 - more not loaded" over
      // three attention cards, which describes nothing the owner can see. That cap is
      // already told honestly where it matters: the per-site counts are withheld rather
      // than stated, and the list says out loud that there is more behind it.
      truncation:
        capped.sites || capped.cameras
          ? { shown: capped.cameras ? cameras.length : sitesResult.data.length, capped: true }
          : undefined,
    };
  }, [services.api, services.session]);

  return useResource<HomeModel>(loader, { isEmpty: (data) => data.sites.length === 0 });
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
  const parent = navigation.getParent() as
    | { navigate: (name: string, params?: unknown) => void }
    | undefined;
  parent?.navigate('Tabs', { screen: tab, params: { screen, params } });
}

function openAttentionTarget(navigation: NavigatesAcrossTabs, target: AttentionTarget | null) {
  // AttentionCard is always pressable, but a card with no target has no
  // honest destination, so pressing it does nothing rather than guessing.
  if (!target) return;
  if (target.screen === 'AlertDetail') {
    openCrossTab(navigation, 'Alerts', 'AlertDetail', { alertId: target.alertId });
  } else {
    openCrossTab(navigation, 'Live', 'CameraDetail', { cameraId: target.cameraId });
  }
}

export default function HomeNavigator() {
  const model = useHomeModel();
  const greeting = greetingForNow(useOwnerFirstName());
  const hasUnreadNotifications = useUnreadNotifications();

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="PortfolioHome">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'PortfolioHome'>) => (
          <PortfolioHomeScreen
            greeting={greeting}
            hasUnreadNotifications={hasUnreadNotifications}
            onOpenAlerts={() => openCrossTab(navigation, 'Alerts', 'AlertsList', {})}
            onOpenAttention={(item: AttentionItem) => openAttentionTarget(navigation, item.target)}
            onOpenAttentionCentre={() => navigation.navigate('AttentionCentre')}
            // The workspace badge is the design's `openSwitcher` (prototype 212). With
            // one business there is nothing to switch to, so it opens that business
            // instead of a picker that can only re-pick what is already picked.
            onOpenBusiness={() => navigation.navigate('BusinessOverview')}
            onOpenCameras={() => openCrossTab(navigation, 'Live', 'LiveGrid', {})}
            onOpenNotifications={() => openCrossTab(navigation, 'More', 'Notifications', {})}
            // The design's eighth Home section is quick access to Insights and Reports.
            // Insights is the header button; Reports had no way in from Home at all.
            onOpenReports={() => openCrossTab(navigation, 'More', 'Reports', {})}
            onOpenSite={(site: SiteSummary) => navigation.navigate('SiteOverview', { site })}
            onRetry={model.reload}
            state={model}
          />
        )}
      </Stack.Screen>
      <Stack.Screen name="BusinessOverview">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'BusinessOverview'>) => (
          <BusinessOverviewScreen
            onBack={() => navigation.goBack()}
            onOpenSite={(site: SiteSummary) => navigation.navigate('SiteOverview', { site })}
            onRetry={model.reload}
            state={model}
          />
        )}
      </Stack.Screen>
      <Stack.Screen name="SiteOverview">
        {({ navigation, route }: NativeStackScreenProps<HomeStackParamList, 'SiteOverview'>) => (
          <SiteOverviewScreen
            onBack={() => navigation.goBack()}
            onOpenAttention={(item: AttentionItem) => openAttentionTarget(navigation, item.target)}
            onOpenCamera={(cameraId: string) =>
              openCrossTab(navigation, 'Live', 'CameraDetail', { cameraId })
            }
            onOpenLive={(site: SiteSummary) =>
              openCrossTab(navigation, 'Live', 'LiveGrid', { siteId: site.id })
            }
            onOpenRecordings={() => openCrossTab(navigation, 'More', 'Recordings', {})}
            onRetry={model.reload}
            site={route.params.site}
            state={model}
          />
        )}
      </Stack.Screen>
      <Stack.Screen name="AttentionCentre">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'AttentionCentre'>) => (
          <AttentionCentreScreen
            onBack={() => navigation.goBack()}
            onOpenAttention={(item: AttentionItem) => openAttentionTarget(navigation, item.target)}
            onRetry={model.reload}
            state={model}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
