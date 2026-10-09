// apps/mobile/src/redesign-v2/insights/PlatesNavigator.tsx
//
// The Plates tab's stack. LnprListScreen and VehicleVisitDetailScreen were both
// written and tested with nothing mounting them, because the build shipped an
// Insights tab in the slot the design gives to Plates
// (Veyviz Mobile v2.dc.html line 1315). This file is that connection.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { scopeLabel, useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import {
  DEFAULT_ANALYTICS_WINDOW,
  projectPlateSummary,
  resolveAnalyticsSite,
  windowLabel,
  type ProjectedPlateSummary,
} from './analyticsProjection';
import { LnprListScreen } from './LnprListScreen';
import {
  projectLnprVisits,
  type ProjectedVehicleVisit,
  type VehicleVisitEvidenceDestination,
} from './lnprProjection';
import { VehicleVisitDetailScreen } from './VehicleVisitDetailScreen';

export type PlatesStackParamList = {
  PlatesList: undefined;
  VehicleVisitDetail: { visitId: string };
};

const Stack = createNativeStackNavigator<PlatesStackParamList>();

// `search` used to only narrow the fifty rows this loader already had in
// hand, so typing a plate the owner knew exists but which sat on page two
// answered "No plates match" - true of the page, false of the fleet. The
// server's own search endpoint takes a `plateText` filter (veyvizPorts.ts,
// already used by the vehicle-history search), so a non-empty query now asks
// it directly instead of grepping the one page already on screen. The result
// is still one page - "one page is a floor, not a total" stays true of a
// search too - but it is a page of matches across every plate read, not
// across the fifty most recent reads.
function useVehicleVisits(search: string) {
  const services = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const loader = useCallback(async (): Promise<LoaderResult<ProjectedVehicleVisit[]>> => {
    const result = await services.api.getLnprVisits(
      services.session,
      siteId,
      1,
      search ? { plateText: search } : undefined,
    );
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
  }, [services, siteId, search]);

  // Keyed on the site and the search together: a new search term is a new
  // question, not a retry of the old one, so a failed search must not show
  // stale rows an earlier, different query happened to answer.
  return useResource<ProjectedVehicleVisit[]>(loader, {
    isEmpty: (rows) => rows.length === 0,
    key: `${siteId ?? ''}|${search}`,
  });
}

// The design's Plates header carries a total and a watchlist count above the
// list (Veyviz Mobile v2.dc.html line 424). Those figures were already on the
// wire and already had labels - the analytics `lpr` section, which only the
// Insights overlay ever asked for. This asks for the same section so the two
// screens report the same counts rather than two ways of counting one visit.
// A failure here leaves the card off; the list below is unaffected, and a
// missing card is honest where a zero would not be.
function usePlateSummary(siteId: string | null) {
  const services = useServices();

  const loader = useCallback(
    async (signal: AbortSignal): Promise<LoaderResult<ProjectedPlateSummary | null>> => {
      if (!siteId) return { ok: true, data: null };
      const result = await services.api.getAnalytics(
        services.session,
        siteId,
        DEFAULT_ANALYTICS_WINDOW,
        signal,
      );
      if (!result.ok) return { ok: false, error: result.error };
      return { ok: true, data: projectPlateSummary(result.data.sections.lpr) };
    },
    [services, siteId],
  );

  return useResource<ProjectedPlateSummary | null>(loader);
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

function openVisitEvidence(
  navigation: NavigatesAcrossTabs,
  destination: VehicleVisitEvidenceDestination,
) {
  const parent = navigation.getParent() as
    | { navigate: (name: string, params?: unknown) => void }
    | undefined;
  parent?.navigate(
    'Tabs',
    destination.kind === 'alert'
      ? {
          screen: 'Alerts',
          params: {
            screen: 'AlertDetail',
            params: { alertId: destination.alertId, openEvidence: true },
          },
        }
      : {
          screen: 'More',
          params: { screen: 'RecordingPlayer', params: { recordingId: destination.recordingId } },
        },
  );
}

export default function PlatesNavigator() {
  const services = useServices();
  // `scopeNotice` is how the owner learns the app chose this scope rather than them -
  // their saved site could not be found, or could not be checked against a full list.
  // Plates can be reached without ever opening the scope selector that otherwise says
  // so, and a plate list narrowed to a site the owner did not pick, presented as though
  // they had, is the kind of quiet substitution this product does not do.
  const { scope, scopeNotice } = useScope();
  // The box updates on every keystroke; the request it drives does not - a
  // request per letter would fire and abandon four requests for every one
  // the owner meant to send. 300ms is long enough to skip the keystrokes in
  // between and short enough that the list still feels like it is reacting
  // to typing, not to a separate "search" button that does not exist here.
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const state = useVehicleVisits(debouncedSearch);
  const site = resolveAnalyticsSite(scope, services.sites ?? []);
  const summary = usePlateSummary(site?.siteId ?? null);

  // Pulling to refresh used to re-ask only the list (state.reload below), so a
  // new visit could appear in the rows while the headline count and its
  // "watchlist hits" caption directly above them kept showing the read from
  // before the pull - two numbers on one screen disagreeing about the same
  // thing. Reloading the summary alongside the list is what keeps them
  // answering the same question after every pull.
  const reload = useCallback(() => {
    state.reload();
    summary.reload();
  }, [state.reload, summary.reload]);

  // The rows and the summary are two independent resources sharing one spinner
  // and one "may be out of date" banner. Without this, a summary that failed to
  // refresh left the old headline on screen with the spinner already retracted
  // and no warning at all - the rows refreshed fine, so `state` alone said
  // everything was current. Folding the
  // summary's own `refreshing`/`stale` into what the list screen is handed
  // means either resource being behind makes the whole screen say so.
  const listState = useMemo(
    () => ({
      ...state,
      refreshing: state.refreshing || summary.refreshing,
      stale: state.stale === true || summary.stale === true || state.status === 'stale',
    }),
    [state, summary.refreshing, summary.stale],
  );

  // getAnalytics answers for exactly one site, but the list below covers
  // whatever the scope says - so at "All sites" the card and the list are
  // counting different things, and the big number reads as a portfolio total it
  // is not. Naming the site the card is for is what keeps the two honest on one
  // screen; the same disclosure is what InsightsOverlay shows for the same
  // narrowing. It stays off when the owner picked the site, because then the
  // card and the list already agree.
  const summaryScope =
    site && !site.chosenByOwner
      ? `Showing ${site.siteName} — plate counts cover one site at a time`
      : null;

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="PlatesList">
        {({ navigation }: NativeStackScreenProps<PlatesStackParamList, 'PlatesList'>) => (
          <LnprListScreen
            onOpenVisit={(visit: ProjectedVehicleVisit) =>
              navigation.navigate('VehicleVisitDetail', { visitId: visit.id })
            }
            onReauthenticate={services.onRequestReauth}
            onRetry={reload}
            onSearchChange={setSearch}
            /* The design's subtitle reads "LNPR · Mehta Group · {{currentSite}}".
               The acronym is off-limits and no tenant display name is on the
               wire, so what is left - and true - is the scope the list is
               showing. */
            scopeLabel={[scopeNotice, scopeLabel(scope)].filter(Boolean).join(' ')}
            search={search}
            state={listState}
            summary={summary.data ?? null}
            summaryScope={summaryScope}
            summaryWindow={windowLabel(DEFAULT_ANALYTICS_WINDOW)}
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
            onOpenEvidence={(destination) => openVisitEvidence(navigation, destination)}
            onOpenRelatedAlert={(alertRef: string) => openRelatedAlert(navigation, alertRef)}
            onReauthenticate={services.onRequestReauth}
            visitId={route.params.visitId}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
