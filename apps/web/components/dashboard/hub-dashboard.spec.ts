/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HubDashboardExperience } from './hub-dashboard';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { clearOperatorReadingSnapshots } from '@/lib/operator-reading-cache';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildGlobalSiteHref, resolveGlobalSiteId } from '@/store/filters';
import { parseWorkspaceFilters, workspaceSearch } from '../alerts/workspace/workspace-state';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
jest.mock('@/i18n/navigation', () => ({ Link: require('next/link').default }));
jest.mock('@/components/live/sd-playback-surface', () => () => null);
jest.mock('@/components/alerts/alert-snapshot-image', () => ({ AlertSnapshotImage: () => null }));
jest.mock('@/components/alerts/incident-event-history', () => ({ IncidentEventHistory: () => null }));
jest.mock('@/components/alerts/incident-summary-details', () => ({ IncidentSummaryDetails: () => null }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({
  access: {
    tenant: { realm: 'demo' },
    permissions: ['analytics.global_kpis.read', 'analytics.history.read'],
    runtimeCapabilities: { dashboardStatsSiteId: 'site-a' },
  }, loading: false,
}) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'scope-a' }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: 'site-a' }) }));
jest.mock('@/hooks/use-dashboard-stats-stream', () => ({
  useDashboardStatsStream: (siteId: string | null) => ({ siteId, status: 'live', selectionKey: siteId, refetch: jest.fn() }),
}));
jest.mock('@/hooks/use-analytics-trends', () => ({ useAnalyticsTrends: () => ({ refetch: async () => false }) }));
jest.mock('@/hooks/use-mock-data', () => {
  const empty: never[] = [];
  const result = { loading: false, error: null, refetch: jest.fn() };
  return {
    useAgents: () => ({ ...result, agents: empty }),
    useInventoryCameras: () => ({ ...result, cameras: empty }),
    useAlerts: () => ({ ...result, alerts: empty }),
    useAlertTaxonomy: () => ({ taxonomyByKey: new Map() }),
    useAlertsStats: () => ({ ...result, stats: { total: 0 } }),
    useSites: () => ({ sites: empty }),
    useZonesRegistry: () => ({ zones: empty }),
  };
});

describe('HubDashboardExperience', () => {
  const source = readFileSync(path.join(__dirname, 'hub-dashboard.tsx'), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
  const chartSource = readFileSync(path.join(__dirname, 'hub-dashboard-charts.tsx'), 'utf8');

  it('wires all five primary destinations to URL-first site scope and localized navigation', () => {
    expect(source).toContain("import { Link as SiteScopedLink } from '@/i18n/navigation'");
    expect(source).toContain('const { siteId: siteFilterId } = useGlobalSiteScope()');
    expect(source).toContain("buildGlobalSiteHref('/inventory', siteFilterId)");
    expect(source).toContain("buildGlobalSiteHref('/live', siteFilterId)");
    expect(source).toContain('buildGlobalSiteHref(REGISTER_ZONE_URL, siteFilterId)');
    expect(source.match(/<SiteScopedLink\b/g)).toHaveLength(5);
    expect(source).toContain('inventoryHref={inventoryHref}');
    expect(source).toContain('href={liveHref}');
    for (const [component, count] of [
      ['UnassignedCameraSection', 1], ['CameraInventoryList', 2], ['ZoneTabs', 1], ['FloorMap', 1],
    ] as const) {
      const callers = [...source.matchAll(new RegExp(`<${component}\\b[\\s\\S]*?/>`, 'g'))];
      expect(callers).toHaveLength(count);
      for (const [caller] of callers) expect(caller).toContain('registerZoneHref={registerZoneHref}');
    }
    const unassigned = source.slice(source.indexOf('<UnassignedCameraSection'), source.indexOf('/>', source.indexOf('<UnassignedCameraSection')));
    expect(unassigned).toContain('siteId={operatorFactsSiteId}');
    const unassignedList = source.slice(source.indexOf('export function UnassignedCameraSection'), source.indexOf('export function buildFloors'));
    expect(unassignedList).toContain('canManageInventory={false}');
    const floorDetails = source.slice(source.indexOf('{selectedFloor && ('), source.indexOf('</main>'));
    for (const component of ['CameraInventoryList', 'ZoneTabs', 'FloorMap']) {
      const caller = floorDetails.match(new RegExp(`<${component}\\b[\\s\\S]*?/>`));
      expect(caller?.[0]).toContain('canManageInventory={canManageInventory}');
    }
    expect(source).not.toContain('href="/live"');
    expect(source).not.toContain('href="/inventory"');
    expect(source).not.toContain('href={REGISTER_ZONE_URL}');
  });

  it.each(['site-a2', 'all'])('keeps cold primary destinations scoped to explicit %s, including zone anchors', (explicitSite) => {
    const siteId = resolveGlobalSiteId(explicitSite, 'stale-site-a1');
    expect(buildGlobalSiteHref('/live', siteId)).toBe(`/live?siteId=${explicitSite}`);
    expect(buildGlobalSiteHref('/inventory', siteId)).toBe(`/inventory?siteId=${explicitSite}`);
    expect(buildGlobalSiteHref('/inventory#zones', siteId)).toBe(`/inventory?siteId=${explicitSite}#zones`);
    expect(buildGlobalSiteHref('/inventory?siteId=all&view=zones#zones', siteId))
      .toBe('/inventory?siteId=all&view=zones#zones');
    expect(buildGlobalSiteHref('/ar/inventory?view=zones#zones', siteId))
      .toBe(`/ar/inventory?view=zones&siteId=${explicitSite}#zones`);
  });

  it('rejects invalid URL periods before the metric-hook content mounts and preserves current defaults', () => {
    const gate = source.slice(source.indexOf('export function HubDashboardExperience'), source.indexOf('function HubDashboardContent'));
    expect(gate).toContain("selection.status === 'invalid'");
    expect(gate).toContain("selection.status === 'pending'");
    expect(gate).toContain('role="status"');
    expect(gate).toContain('role="alert"');
    expect(gate).not.toContain('useAlertsStats');
    expect(source).toContain('fixedPeriod ?? { from: startOfDay, to: nowMinute }');
    expect(source).toContain('periodLabel={fixedPeriod');
  });

  it('requests grouped incident totals for the card without restricting severity', () => {
    const request = source.slice(
      source.indexOf('const { stats: incidentStats'),
      source.indexOf('stats: attentionIncidentStats,'),
    );
    expect(request).toContain("view: 'incidents'");
    expect(request).toContain('from: incidentRange.from');
    expect(request).toContain('to: incidentRange.to');
    expect(request).toContain('siteId: selectedSiteId');
    expect(request).not.toContain('severity');
    expect(source).toContain('incidentCount={incidentStats.total}');
    expect(source).toContain(
      'href={buildDashboardIncidentHref({\n                  from: incidentRange.from,\n                  to: incidentRange.to,\n                  siteId: selectedSiteId,\n                  locale,\n                })}',
    );
    const hooks = readFileSync(path.join(__dirname, '../../hooks/use-mock-data.ts'), 'utf8');
    const statsHook = hooks.slice(hooks.indexOf('export function useAlertsStats('));
    expect(statsHook).toContain("params.set('view', filters.view)");
    expect(statsHook).toContain('const { requestSiteId } = useGlobalSiteScope()');
    expect(statsHook).toContain("if (requestSiteId) params.set('siteId', requestSiteId)");
    expect(statsHook).toContain(
      'requestSiteId,\n    filters?.view,\n    filters?.includeBuckets,',
    );
  });

  it('labels detection totals separately from grouped incidents', () => {
    const detectionRequest = source.slice(
      source.indexOf('stats: alertStats'),
      source.indexOf('const { stats: incidentStats'),
    );
    expect(detectionRequest).toContain("view: 'detections'");

    const messages = readFileSync(path.join(__dirname, '../../i18n/messages/dashboard.ts'), 'utf8');
    expect(messages).toContain("criticalAlerts: '{count} high/critical detections'");
    expect(messages).toContain("attentionAlerts: '{count} attention incidents'");
    expect(messages).toContain("alerts: '{count} high/critical detections'");
  });

  it('counts and opens the same all-severity incident window from System Alerts', () => {
    const incidentRequest = source.slice(
      source.indexOf('const { stats: incidentStats'),
      source.indexOf('stats: attentionIncidentStats,'),
    );
    expect(incidentRequest).toContain("view: 'incidents'");
    expect(incidentRequest).toContain('from: incidentRange.from');
    expect(incidentRequest).toContain('to: incidentRange.to');
    expect(incidentRequest).toContain('siteId: selectedSiteId');
    expect(incidentRequest).not.toContain('severity');
    expect(source).toContain('incidentCount={incidentStats.total}');
    expect(source).toContain('href={buildDashboardIncidentHref({');
  });

  it('uses a grouped medium-severity incident total for attention instead of the 200-row feed', () => {
    const attentionRequest = source.slice(
      source.indexOf('stats: attentionIncidentStats,'),
      source.indexOf('const { snapshot'),
    );
    expect(attentionRequest).toContain("view: 'incidents'");
    expect(source).toContain("const attentionSeverityFilter = useMemo(() => ['medium'], []);");
    expect(attentionRequest).toContain('severity: attentionSeverityFilter');
    expect(source).toContain('const attentionIncidentsToday = attentionIncidentStats.total;');
    expect(source).toContain('attentionIncidentStatsError === null');
    expect(source).toContain('attentionIncidentStatsError].find(');
    expect(source).toContain(
      'hasAttentionAlerts: attentionIncidentsToday !== null && attentionIncidentsToday > 0',
    );
    expect(source).not.toContain("alerts.filter((a) => a.severity === 'attention').length");
  });

  it('keeps incoming category, severity, camera, site, and time filters on the Alerts route', () => {
    const alertsPage = readFileSync(
      path.join(__dirname, '../../app/[locale]/alerts/page.tsx'),
      'utf8',
    );
    const incoming = new URLSearchParams({ severity: 'critical', category: 'operational',
      cameraId: 'camera-a', siteId: 'site-a', from: '1000', to: '3000',
      timeBasis: 'detection_event_time', alertId: 'event-a' });
    const filters = parseWorkspaceFilters(incoming);
    expect(filters).toMatchObject({ severity: 'critical', category: 'operational',
      cameraId: 'camera-a', siteId: 'site-a', from: 1000, to: 3000,
      timeBasis: 'detection_event_time', alertId: 'event-a' });
    expect(parseWorkspaceFilters(new URLSearchParams(workspaceSearch(filters)))).toEqual(filters);

    expect(alertsPage).toContain('parseWorkspaceFilters(new URLSearchParams(search))');
    expect(alertsPage).toContain('setFilters(parseWorkspaceFilters(initialParams))');
    expect(alertsPage).toContain("siteId: site.siteId === 'all' ? undefined : site.siteId");
    expect(alertsPage).toContain("if ('siteId' in patch) site.setSiteId(patch.siteId || 'all')");
    expect(alertsPage).toContain("else next.siteId = site.siteId === 'all' ? undefined : site.siteId");
    expect(alertsPage).toContain('const nextSearch = workspaceSearch(next)');
    expect(alertsPage).toContain('router.push(target, { scroll: false })');
    expect(alertsPage).toContain('const queryFilters = useMemo(() => ({ ...effectiveFilters,');
    expect(alertsPage).toContain('const linkedParent = filters.alertId && filters.incidentId ? filters.incidentId : undefined');
    expect(alertsPage).toContain('const requestedDetailId = linkedParent ?? detailId');
    expect(alertsPage).toContain('useAlertsWorkspace(queryFilters, enabled, requestedDetailId)');

    const workspaceHook = readFileSync(
      path.join(__dirname, '../alerts/workspace/use-alerts-workspace.ts'), 'utf8',
    );
    expect(workspaceHook).toContain('const key = workspaceSearch(filters)');
    expect(workspaceHook).toContain("filters.alertId ? { alertId: filters.alertId } : key");
    expect(workspaceHook).toContain("params.set('view', 'events')");
  });

  it('uses the sole authorized site for All sites and asks for a site when All is ambiguous', () => {
    const siteScope = source.slice(
      source.indexOf('const operatorFactsSiteId'),
      source.indexOf('const estimateStream'),
    );
    expect(siteScope).toContain('sites.length === 1 ? (sites[0]?.id ?? null) : null');
    expect(siteScope).toContain("siteFilterId === 'all' && sites.length > 1");
    expect(siteScope).toContain('canReadDashboardStatsForSite(access, operatorFactsSiteId)');
    const accessSource = readFileSync(path.join(__dirname, '../../lib/access-control.ts'), 'utf8');
    expect(accessSource).toContain("hasAccess(access, { any: ['analytics.history.read'] })");
    expect(accessSource).toContain('access?.runtimeCapabilities?.dashboardStatsSiteId === siteId');
    expect(accessSource).toContain('access?.runtimeCapabilities?.dashboardStatsAllAuthorizedSites === true');
    expect(source).toContain('canReadSiteEstimateHistory ? operatorFactsSiteId : null');
    expect(source).toContain('siteSelectionRequired={siteSelectionRequired}');
    expect(source).toContain("t('occupancy.selectSiteTitle')");
    expect(source).toContain("t('occupancy.selectSiteDescription')");
  });

  it('shows bounded alert text and links incident details to camera, rule, and recording', () => {
    expect(source).toContain('w-full min-w-0 overflow-hidden rounded-xl');
    expect(source).toContain('[overflow-wrap:anywhere]');
    expect(source).toContain('const cameraHref = `/${locale}/live?');
    expect(source).toContain('const recordingHref = `/${locale}/recordings?');
    expect(source).toContain('const ruleHref = `/${locale}/admin/tools/drawing?');
    expect(source).toContain("t('alertSheet.openRecording')");
    expect(source).toContain("t('alertSheet.openRule')");
  });

  it('keeps alert image and recording clip media inside app dialogs', () => {
    expect(source).not.toContain('alertMediaDownloadUrl');
    expect(source).not.toContain('/web-api/media/alerts/${encodeURIComponent(alert.id)}/download');
    expect(source).toContain("const openMediaDialog = (kind: 'snapshot' | 'clip', trigger: HTMLButtonElement) => {");
    expect(source).toContain('mediaTriggerRef.current = trigger');
    expect(source).toContain('setMediaFailed(false);');
    expect(source).toContain('setMediaLoading(true);');
    expect(source).toContain('setMediaRetryToken(0);');
    expect(source).toContain('setMediaDialog(kind)');
    expect(source).toContain("openMediaDialog(evidenceMedia.imageUrl ? 'snapshot' : 'clip', event.currentTarget)");
    expect(source).toContain("openMediaDialog('clip', event.currentTarget)");
    expect(source).toContain('<Dialog open={mediaDialog !== null}');
    expect(source).toContain("const mediaUrl = mediaDialog === 'clip' ? evidenceMedia.videoUrl : evidenceMedia.imageUrl;");
    expect(source).toContain('const mediaSrc = mediaUrl && mediaRetryToken > 0');
    expect(source).toContain("mediaUrl.includes('?') ? '&' : '?'");
    expect(source).toContain('retry=${mediaRetryToken}');
    const clipBranch = source.slice(
      source.indexOf("mediaDialog === 'clip' && mediaSrc ?"),
      source.indexOf(") : mediaDialog === 'snapshot' && mediaSrc ?"),
    );
    expect(clipBranch).toContain('<video');
    expect(clipBranch).toContain('key={mediaSrc}');
    expect(clipBranch).toContain('src={mediaSrc}');
  });

  it('scopes alert evidence and counts to the selected site cameras', () => {
    expect(source).toContain('filteredCameras = useMemo(');
    expect(source).toContain('normalizeId(camera.site) === normalizeId(operatorFactsSiteId)');
    expect(source).toContain('if (!camera) {');
    expect(source).toContain("normalizeId(camera.site) !== normalizeId(siteFilterId ?? '')");
    expect(source).toContain('getDashboardSideAlertsCount(alertsAvailable ? alerts : null)');
    expect(source).not.toContain('useAlertStats');
  });

  it('shows empty, offline, and unavailable camera states without claiming zero is healthy', () => {
    expect(source).toContain('total === 0');
    expect(source).toContain("t('cameraStatus.empty')");
    expect(source).toContain("t('cameraStatus.unavailableDescription')");
    expect(source).toContain("t('cameraStatus.camerasOffline', { count: offline })");
    expect(source).toContain("t('cameraStatus.unknownStatus')");
    expect(source).toContain("camera.streamStatus === 'down'");
  });

  it('starts a site-scoped dashboard report without a recipient lookup preflight', () => {
    const handlerStart = source.indexOf('const handleSendReport = async () => {');
    const handlerEnd = source.indexOf('\n  if (dashboardAccessDenied)', handlerStart);
    const handler = source.slice(handlerStart, handlerEnd);

    expect(handlerStart).toBeGreaterThanOrEqual(0);
    expect(handlerEnd).toBeGreaterThan(handlerStart);
    expect(handler).toContain('requestDashboardReport({');
    expect(handler).toContain('site: operatorFactsSiteId ?? undefined');
    expect(handler).toContain('pollReportDeliveryStatus(reportId, controller)');
    expect(handler).toContain("title: t('header.reportSentTitle')");
    expect(handler).not.toContain('/reports/recipients');
  });

  it('uses current owner facts independently while retaining site-scoped estimate history', () => {
    expect(source).toContain('current={mallEstimate}');
    expect(source).toContain("'site-estimate-history'");
    expect(source).toContain('siteEstimateHistory?.current');
    expect(source).toContain('useOperatorFacts(');
    expect(source).toContain("'analytics.global_kpis.read'");
    expect(source).toContain('selectCurrentSiteEstimate({');
    expect(source).toContain('const mallEstimate = currentEstimate?.value ?? null');
    expect(source).toContain('observedAt={currentEstimate?.observedAt ?? null}');
    expect(source).toContain('<FloorCarousel');
    expect(source).toContain('<FloorMap');
    expect(source).toContain('<SideAlertsPanel');
    expect(source).toContain('estimateStream.siteId === operatorFactsSiteId');
    expect(source).toContain('history={siteEstimateHistory?.points ?? []}');
    expect(source).toContain('value: point.value');
    expect(chartSource).toContain('connectNulls={false}');
    expect(chartSource).toContain('domain={[from, to]}');
    expect(source).toContain('point.ts >= from && point.ts <= to');
    expect(
      source.slice(
        source.indexOf('function Header('),
        source.indexOf('function CameraStatusCard('),
      ),
    ).not.toContain('peopleEstimateUnavailable');
    expect(chartSource).toContain('selectPeopleHistoryReading(data, d, hasCrossings ? historyClick : null)');
    expect(chartSource).toContain('if (timestamp === undefined) return null');
    expect(source).not.toContain('<CustomerDashboard');
  });
});

it('refreshes the Dashboard area reading on its visible tick with live site history and stops requests after a denial', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });
  const elementMethods = {
    scrollIntoView: HTMLElement.prototype.scrollIntoView,
    hasPointerCapture: HTMLElement.prototype.hasPointerCapture,
    releasePointerCapture: HTMLElement.prototype.releasePointerCapture,
  };
  Object.assign(HTMLElement.prototype, {
    scrollIntoView: jest.fn(), hasPointerCapture: jest.fn(() => false), releasePointerCapture: jest.fn(),
  });
  const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const fetch = jest.mocked(authenticatedFetch);
  const response = (value: number) => ({
    ok: true, status: 200, json: async () => ({
      responseVersion: 'operator.site-facts.v1', tenantId: 'demo', siteId: 'site-a', siteLabel: 'Site A',
      reportingTime: { status: 'unavailable', ianaTimezone: null, businessDayStartsAt: null, window: null, reason: 'not_configured' },
      areas: [{
        responseVersion: 'operator.fact.v1', contractVersion: 2, tenantId: 'demo',
        metric: 'area_people_count', unit: 'people', calculation: 'direct_reading',
        scope: { kind: 'named_area', id: 'lobby', label: 'Lobby' },
        status: 'available', value, observedAt: '2026-11-30T00:00:00Z',
        businessDate: null, timezone: null, timePolicyVersion: null, quality: { state: 'good' },
        source: { perimeterOrBoundaryIds: ['lobby'], methodVersion: 'v2', exactness: 'direct_observation' },
      }],
      boundaries: [],
    }),
  } as Response);
  fetch.mockResolvedValueOnce(response(3)).mockResolvedValueOnce(response(0)).mockResolvedValueOnce(response(2))
    .mockResolvedValueOnce({ ok: false, status: 403 } as Response);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const count = () => host.querySelector('[data-testid="area-fact-lobby-value"]')?.textContent;
  jest.useFakeTimers();
  clearOperatorReadingSnapshots();
  try {
    await act(async () => root.render(React.createElement(HubDashboardExperience)));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]).toBe('/web-api/analytics/operator-facts?siteId=site-a');
    const trigger = host.querySelector('[role="combobox"]')!;
    await act(async () => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const option = document.querySelector('[role="option"]')!;
    expect(option.textContent).toBe('Lobby');
    await act(async () => option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(count()).toBe('3');
    expect(host.querySelector('[data-testid="site-total-summary"]')).toBeNull();

    await act(async () => jest.advanceTimersByTimeAsync(30_000));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(count()).toBe('0');

    const refresh = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'header.refreshData')!;
    await act(async () => refresh.click());
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(count()).toBe('2');

    visibility.mockReturnValue('hidden');
    await act(async () => jest.advanceTimersByTimeAsync(30_000));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(count()).toBe('2');

    visibility.mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(count()).toBeUndefined();
    expect(host.querySelector('[data-testid="operator-facts-unavailable"]')).not.toBeNull();

    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(fetch).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    fetch.mockReset();
    visibility.mockRestore();
    Object.assign(HTMLElement.prototype, elementMethods);
    jest.useRealTimers();
    clearOperatorReadingSnapshots();
  }
});
