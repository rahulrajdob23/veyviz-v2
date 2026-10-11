import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildGlobalSiteHref, resolveGlobalSiteId } from '@/store/filters';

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
    expect(source.match(/registerZoneHref=\{registerZoneHref\}/g)).toHaveLength(3);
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
    const filterHook = alertsPage.slice(
      alertsPage.indexOf('function useAlertFilters'),
      alertsPage.indexOf('function filterAlerts'),
    );

    for (const key of ['severity', 'category', 'cameraId', 'siteId', 'from', 'to']) {
      expect(filterHook).toContain(`params?.get('${key}')`);
    }
    for (const key of ['severity', 'category', 'cameraId']) {
      expect(alertsPage).toContain(`setFilterParam('${key}'`);
    }
    expect(alertsPage).toContain('const { siteId: globalSiteId } = useGlobalSiteScope()');
    expect(alertsPage).toContain("params.set('siteId', globalSiteId)");
    expect(alertsPage).toContain("params.set('from'");
    expect(alertsPage).toContain("params.set('to'");
    expect(alertsPage).toContain('new URLSearchParams(currentSearch)');

    const requestFiltersStart = alertsPage.indexOf('const queryFilters: AlertsFilter');
    const requestFilters = alertsPage.slice(
      requestFiltersStart,
      alertsPage.indexOf('const apiMembershipFilters =', requestFiltersStart),
    );
    expect(requestFilters).toContain('...filtersState.filters');
    expect(requestFilters).toContain("view: searchParams?.get('alertId') ? 'events' : 'incidents'");
    expect(requestFilters).toContain("searchParams?.get('timeBasis') === 'detection_event_time'");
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

  it('keeps the original occupancy and floor layout with site-scoped verified estimate history', () => {
    expect(source).toContain('current={mallEstimate}');
    expect(source).toContain("'site-estimate-history'");
    expect(source).toContain('siteEstimateHistory?.current');
    expect(source).toContain("estimateStream.status === 'live'");
    expect(source).toContain('!estimateStream.estimateExpired');
    expect(source).not.toContain('useOperatorFacts(');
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
    expect(chartSource).toContain('d.value === null');
    expect(source).not.toContain('<CustomerDashboard');
    expect(source).not.toContain('<OperatorFactsPanel');
  });
});
