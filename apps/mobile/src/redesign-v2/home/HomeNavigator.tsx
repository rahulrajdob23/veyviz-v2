// apps/mobile/src/redesign-v2/home/HomeNavigator.tsx
//
// Wires the three already-built Home screens into one stack and loads the
// data they share. Portfolio Home, Site Overview and Attention Centre were
// written, tested and committed with nothing that mounted them - the Home
// tab still rendered its placeholder. This file is that connection.
import React, { useCallback } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { useServices } from '../state/ServicesContext';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { AttentionCentreScreen } from './AttentionCentreScreen';
import type { AttentionItem, AttentionTarget } from './attentionRanking';
import { projectHome, type HomeModel, type SiteSummary } from './homeProjection';
import { PortfolioHomeScreen } from './PortfolioHomeScreen';
import { buildNameMaps } from './records';
import { SiteOverviewScreen } from './SiteOverviewScreen';

// This tab's own pushed-screen param list, matching the pattern every other
// tab's own Navigator uses (see MoreNavigator.tsx).
export type HomeStackParamList = {
  PortfolioHome: undefined;
  SiteOverview: { site: SiteSummary };
  AttentionCentre: undefined;
};

const Stack = createNativeStackNavigator<HomeStackParamList>();

function greetingForNow(accountLabel: string): string {
  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  // The design greets the owner by name ("Good evening, Rajan"). accountLabel
  // is the only name Home ever receives, so its first token is used; an
  // empty label still greets, just without a name rather than a fabricated one.
  const firstName = accountLabel.trim().split(/\s+/)[0];
  return firstName ? `${timeGreeting}, ${firstName}` : timeGreeting;
}

function useHomeModel() {
  const services = useServices();

  const loader = useCallback(async (): Promise<LoaderResult<HomeModel>> => {
    const [sitesResult, camerasResult, zonesResult, alertsResult, aggregateResult] =
      await Promise.all([
        services.api.listSites(services.session),
        services.api.getCameras(services.session),
        services.api.listZones(services.session),
        services.api.getAlerts(services.session, undefined, 1, { status: 'open' }),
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
      truncation:
        capped.sites || capped.cameras
          ? { shown: capped.cameras ? cameras.length : sitesResult.data.length, capped: true }
          : undefined,
    };
  }, [services]);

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
  const services = useServices();
  const model = useHomeModel();
  const greeting = greetingForNow(services.accountLabel);

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="PortfolioHome">
        {({ navigation }: NativeStackScreenProps<HomeStackParamList, 'PortfolioHome'>) => (
          <PortfolioHomeScreen
            greeting={greeting}
            onOpenAttention={(item: AttentionItem) => openAttentionTarget(navigation, item.target)}
            onOpenAttentionCentre={() => navigation.navigate('AttentionCentre')}
            onOpenInsights={() => openCrossTab(navigation, 'Insights', 'InsightsHub', {})}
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
