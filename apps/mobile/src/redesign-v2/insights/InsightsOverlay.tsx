// apps/mobile/src/redesign-v2/insights/InsightsOverlay.tsx
//
// Insights is not a tab. In the design it is a 42x42 top-bar button carrying
// aria-label="Insights" that calls `openAnalytics` and slides an overlay over
// whichever tab you were on - Home (Veyviz Mobile v2.dc.html line 217), Alerts
// (322), Live (383) and Plates (437) all show it.
//
// One Modal is mounted once, above the tab navigator (navigation/AppTabs.tsx),
// and the four screens each drop an <InsightsButton /> into their top bar. That
// keeps the screens themselves pure - the button reads context, it never
// fetches - while the analytics request lives in exactly one place instead of
// being repeated per tab.
import { useTranslation } from 'react-i18next';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Modal, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';

import type {
  MobileAnalyticsResponse,
  MobileOperatorSiteFactSnapshot,
} from '../../services/veyvizPorts';
import { IconButton } from '../design-system/components';
import { useScreenInsets } from '../design-system/safeArea';
import { useTheme } from '../design-system/theme';
import { useScope } from '../state/ScopeContext';
import { useOptionalServices, useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import {
  DEFAULT_ANALYTICS_WINDOW,
  resolveAnalyticsSite,
  type AnalyticsWindow,
} from './analyticsProjection';
import { InsightsHomeScreen } from './InsightsHomeScreen';
import { analyticsMatchesRequest, analyticsAlertIntent } from './analyticsIntent';
import { navigateToTabScreen, type CrossTabNavigation } from '../navigation/crossTabNavigation';
import { useCapability } from '../state/CapabilityContext';

const InsightsOverlayContext = createContext<{ open: (navigation: CrossTabNavigation | null) => void }>({ open: () => undefined });

export function useInsightsOverlay() {
  return useContext(InsightsOverlayContext);
}

// The design's bar-chart glyph is `M4 20V10M10 20V4M16 20v-7M22 20H2`. Material's
// bar-chart is the nearest stand-in until the icon pass (CONFORMANCE-GAPS.md
// item 5) replaces every icon with the prototype's own paths.
export function InsightsButton({ minimumSize }: { minimumSize?: number } = {}) {
  const { t: tx } = useTranslation('insights');
  const { open } = useInsightsOverlay();
  const navigation = useContext(NavigationContext);
  return <IconButton accessibilityLabel={tx('title')} icon="bar-chart" minimumSize={minimumSize} onPress={() => open(navigation ?? null)} />;
}

function useAnalytics(siteId: string | null, window: AnalyticsWindow) {
  const { t: tx } = useTranslation('insights');
  const services = useServices();

  const loader = useCallback(
    async (signal: AbortSignal): Promise<LoaderResult<MobileAnalyticsResponse>> => {
      if (!siteId) {
        return { ok: false, error: { code: 'no_site_scope', message: '', retryable: false } };
      }
      const result = await services.api.getAnalytics(services.session, siteId, window, signal);
      if (result.ok && !analyticsMatchesRequest(result.data, services.session.tenantId, siteId, window)) {
        return { ok: false, error: { code: 'analytics_scope_mismatch', message: tx('analytics.unverified'), retryable: true } };
      }
      return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
    },
    [services, siteId, window, tx],
  );

  return useResource<MobileAnalyticsResponse>(loader);
}

function useOperatorFacts(siteId: string | null) {
  const services = useServices();

  const loader = useCallback(
    async (signal: AbortSignal): Promise<LoaderResult<MobileOperatorSiteFactSnapshot>> => {
      if (!siteId) {
        return { ok: false, error: { code: 'no_site_scope', message: '', retryable: false } };
      }
      const result = await services.api.getOperatorFacts(services.session, siteId, signal);
      return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
    },
    [services, siteId],
  );

  return useResource<MobileOperatorSiteFactSnapshot>(loader);
}

function InsightsOverlayBody({ onClose, navigation }: { onClose: () => void; navigation: CrossTabNavigation | null }) {
  const { t: tx } = useTranslation('insights');
  const insets = useScreenInsets();
  const theme = useTheme();
  const { scope, scopeNotice, setScope } = useScope();
  const services = useServices();
  const platesEnabled = useCapability('lnpr');
  const [window, setWindow] = useState<AnalyticsWindow>(DEFAULT_ANALYTICS_WINDOW);

  // The sites are already on the services context from sign-in, so resolving
  // the analytics site needs no extra fetch.
  const site = useMemo(
    () => resolveAnalyticsSite(scope, services.sites ?? []),
    [scope, services.sites],
  );

  // Never a silent narrowing: when the app picked the site rather than the
  // owner, the header says so in the same breath as the name.
  //
  // The notice comes first and applies to both branches. It is how the owner learns the
  // app changed their scope for them - their saved site could not be found, or could not
  // be checked - and Insights is reachable without ever opening the scope selector that
  // otherwise carries it. Without this, Insights answered for a site the owner never
  // chose and said only that insights cover one site at a time, which explains the
  // narrowing and not the substitution.
  const scopeLabel = site
    ? [
        scopeNotice,
        site.chosenByOwner
          ? site.siteName
          : tx('scope.insights', { site: site.siteName }),
      ]
        .filter(Boolean)
        .join(' ')
    : null;

  const state = useAnalytics(site?.siteId ?? null, window);
  const peopleCountsState = useOperatorFacts(site?.siteId ?? null);
  const retryAll = useCallback(() => {
    state.reload();
    peopleCountsState.reload();
  }, [peopleCountsState.reload, state.reload]);

  return (
    // Native Modal content does not inherit the app root's safe-area padding.
    <View testID="insights-modal-content" style={{ flex: 1, backgroundColor: theme.color.bg, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>
    <InsightsHomeScreen
      onClose={onClose}
      onRetry={retryAll}
      onSelectWindow={setWindow}
      onReauthenticate={services.onRequestReauth}
      onReviewAlerts={navigation && site && state.data && state.data.sections.alerts.status !== 'unavailable' ? () => {
        const intent = analyticsAlertIntent(state.data!);
        if (!intent) return;
        setScope({ kind: 'site', siteId: site.siteId, siteName: site.siteName });
        onClose();
        navigateToTabScreen(navigation, 'Alerts', 'AlertsList', intent);
      } : undefined}
      onViewPlates={navigation && platesEnabled && site ? () => {
        setScope({ kind: 'site', siteId: site.siteId, siteName: site.siteName });
        onClose();
        navigateToTabScreen(navigation, 'Plates', 'PlatesList');
      } : undefined}
      peopleCountsState={peopleCountsState}
      scopeLabel={scopeLabel}
      siteId={site?.siteId ?? null}
      siteNames={services.names?.site}
      state={state}
      window={window}
    />
    </View>
  );
}

export function InsightsOverlayProvider({ children }: { children: React.ReactNode }) {
  const checkingAccess = useOptionalServices()?.checkingForegroundAccess === true;
  const [opened, setOpened] = useState<{ navigation: CrossTabNavigation | null } | null>(null);
  const value = useMemo(() => ({
    open: (navigation: CrossTabNavigation | null) => {
      if (!checkingAccess) setOpened({ navigation });
    },
  }), [checkingAccess]);
  const close = useCallback(() => setOpened(null), []);
  useEffect(() => {
    if (checkingAccess) close();
  }, [checkingAccess, close]);

  return (
    <InsightsOverlayContext.Provider value={value}>
      {children}
      {/* onRequestClose is what makes Android's hardware Back dismiss the
          overlay rather than leave the app. The body is only mounted while the
          overlay is open, so nothing fetches analytics until it is asked for. */}
      {!checkingAccess && <Modal animationType="slide" onRequestClose={close} visible={opened !== null}>
        {opened ? <InsightsOverlayBody onClose={close} navigation={opened.navigation} /> : null}
      </Modal>}
    </InsightsOverlayContext.Provider>
  );
}
