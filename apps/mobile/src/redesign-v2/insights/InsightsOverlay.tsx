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
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Modal } from 'react-native';

import type { MobileAnalyticsResponse } from '../../services/veyvizPorts';
import { IconButton } from '../design-system/components';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import { InsightsHomeScreen } from './InsightsHomeScreen';

const InsightsOverlayContext = createContext<{ open: () => void }>({ open: () => undefined });

export function useInsightsOverlay() {
  return useContext(InsightsOverlayContext);
}

// The design's bar-chart glyph is `M4 20V10M10 20V4M16 20v-7M22 20H2`. Material's
// bar-chart is the nearest stand-in until the icon pass (CONFORMANCE-GAPS.md
// item 5) replaces every icon with the prototype's own paths.
export function InsightsButton() {
  const { open } = useInsightsOverlay();
  return <IconButton accessibilityLabel="Insights" icon="bar-chart" onPress={open} />;
}

// getAnalytics takes a required siteId, and analyticsScopeNotice already answers
// "no site chosen" with a real instruction rather than an empty chart, so an
// all-sites scope is passed straight through as null and never fetched.
function useAnalytics(siteId: string | null) {
  const services = useServices();

  const loader = useCallback(
    async (signal: AbortSignal): Promise<LoaderResult<MobileAnalyticsResponse>> => {
      if (!siteId) {
        return { ok: false, error: { code: 'no_site_scope', message: '', retryable: false } };
      }
      const result = await services.api.getAnalytics(services.session, siteId, '7d', signal);
      return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
    },
    [services, siteId],
  );

  return useResource<MobileAnalyticsResponse>(loader);
}

function InsightsOverlayBody({ onClose }: { onClose: () => void }) {
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : null;
  const state = useAnalytics(siteId);
  return (
    <InsightsHomeScreen onClose={onClose} onRetry={state.reload} siteId={siteId} state={state} />
  );
}

export function InsightsOverlayProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open: () => setOpen(true) }), []);
  const close = useCallback(() => setOpen(false), []);

  return (
    <InsightsOverlayContext.Provider value={value}>
      {children}
      {/* onRequestClose is what makes Android's hardware Back dismiss the
          overlay rather than leave the app. The body is only mounted while the
          overlay is open, so nothing fetches analytics until it is asked for. */}
      <Modal animationType="slide" onRequestClose={close} visible={open}>
        {open ? <InsightsOverlayBody onClose={close} /> : null}
      </Modal>
    </InsightsOverlayContext.Provider>
  );
}
