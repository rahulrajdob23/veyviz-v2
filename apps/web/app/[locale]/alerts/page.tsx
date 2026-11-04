'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { Route } from 'next';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { AccessDeniedState } from '@/components/access-denied-state';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useAlertTaxonomy, useAgents, useInventoryCameras, useZonesRegistry } from '@/hooks/use-mock-data';
import { resolveAlertsCameraScope } from '@/lib/alerts-camera-scope';
import { clearPreviousAlertsScope, readRememberedAlertsUrl, rememberAlertsUrl, resolveAlertsSearch } from '@/lib/alerts-url-state';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { AlertsWorkspace, type TopologyOption } from '@/components/alerts/workspace/alerts-workspace';
import { useAlertsWorkspace } from '@/components/alerts/workspace/use-alerts-workspace';
import { resolveLinkedIncident } from '@/components/alerts/workspace/linked-incident';
import { alertKey, parseWorkspaceFilters, workspaceSearch, type WorkspaceFilters } from '@/components/alerts/workspace/workspace-state';
import { AlertsLanding } from '@/components/alerts/alerts-landing';
import { ResponsePolicyCameraPage } from '@/components/alerts/response-policy/response-policy-camera-page';
import { hasAccess } from '@/lib/access-control';

export default function AlertsPage() {
  const w = useTranslations('alertsWorkspace');
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  return <MenuRouteGate menuId="alerts"><AlertsLanding loading={loading || !scope} error={Boolean(error)}
    canReadAlerts={hasAccess(access, { any: ['alerts.alerts.read'] })}
    canReadPolicies={hasAccess(access, { any: ['alerts.response_policies.read'] })}
    alerts={scope ? <ScopedAlertsWorkspace key={scope} scope={scope} /> : null} policies={<ResponsePolicyCameraPage />}
    unavailable={<div className="flex h-full items-center justify-center text-sm text-muted-foreground" role="status">{w('loadingWorkspace')}</div>} />
  </MenuRouteGate>;
}

function ScopedAlertsWorkspace({ scope }: { scope: string }) {
  const w = useTranslations('alertsWorkspace');
  const locale = useLocale();
  const { data: session } = useSession();
  const site = useGlobalSiteScope();
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const search = params?.toString() ?? '';
  const [ready, setReady] = useState(false);
  const initialized = useRef(false);
  const navigationSearch = useRef(search);
  const pendingSearch = useRef<string | null>(null);
  const [filters, setFilters] = useState<WorkspaceFilters>(() => parseWorkspaceFilters(new URLSearchParams(search)));
  const [selectedId, setSelectedId] = useState<string>();
  const [detailId, setDetailId] = useState<string>();
  const inventory = useInventoryCameras({ includeLiveStatus: false });
  const { agents } = useAgents();
  const { zones } = useZonesRegistry();
  const { taxonomy, isTaxonomyTrusted, loading: taxonomyLoading, refetch: refreshTaxonomy } = useAlertTaxonomy();

  useEffect(() => {
    if (!initialized.current) {
      initialized.current = true;
      const changedScope = clearPreviousAlertsScope(scope);
      const initial = resolveAlertsSearch(changedScope ? '' : search, changedScope ? null : readRememberedAlertsUrl(scope));
      const initialParams = new URLSearchParams(initial);
      if (!initialParams.has('siteId') && site.siteId !== 'all') initialParams.set('siteId', site.siteId);
      const restored = initialParams.toString();
      navigationSearch.current = restored;
      setFilters(parseWorkspaceFilters(initialParams));
      if (restored !== search) { pendingSearch.current = restored; router.replace((restored ? `${pathname}?${restored}` : pathname) as Route, { scroll: false }); }
      setReady(true);
      return;
    }
    if (pendingSearch.current !== null) {
      if (pendingSearch.current === search) { navigationSearch.current = search; pendingSearch.current = null; }
      return;
    }
    if (navigationSearch.current !== search) {
      navigationSearch.current = search;
      setFilters(parseWorkspaceFilters(new URLSearchParams(search)));
      setSelectedId(undefined);
    }
  }, [scope, search, pathname, router, site.siteId]);

  const effectiveFilters = useMemo(() => ({ ...filters, siteId: site.siteId === 'all' ? undefined : site.siteId }), [filters, site.siteId]);
  const cameraScope = resolveAlertsCameraScope(filters.cameraId ?? (filters.topologyKind === 'camera' && !filters.topologyUnassigned ? filters.topologyId ?? 'all' : 'all'), inventory.cameras, {
    tenantId: session?.tenant?.trim() || null, siteId: site.siteId,
    ready: ready && inventory.registryComplete && !inventory.loading && !inventory.error && !inventory.stale,
  });
  const queryFilters = useMemo(() => ({ ...effectiveFilters,
    ...(filters.cameraId && cameraScope.cameraId ? { cameraId: cameraScope.cameraId } : {}),
    ...(filters.topologyKind === 'camera' && cameraScope.cameraId ? { topologyId: cameraScope.cameraId } : {}),
  }), [effectiveFilters, filters.cameraId, filters.topologyKind, cameraScope.cameraId]);
  const enabled = ready && (Boolean(filters.alertId) || site.ready && cameraScope.available);
  const linkedParent = filters.alertId && filters.incidentId ? filters.incidentId : undefined;
  const requestedDetailId = linkedParent ?? detailId;
  const data = useAlertsWorkspace(queryFilters, enabled, requestedDetailId);
  const topology = useMemo<TopologyOption[]>(() => {
    const options: TopologyOption[] = site.sites.map((entry) => ({ kind: 'site', id: entry.id, label: entry.name }));
    const permitted = inventory.cameras.filter((camera) => camera.permitted !== false && (site.siteId === 'all' || camera.site === site.siteId));
    const floorIds = new Set(permitted.map((camera) => camera.agentId));
    const zoneIds = new Set(permitted.map((camera) => camera.zoneId));
    for (const floor of agents) if (floorIds.has(floor.id)) options.push({ kind: 'floor', id: floor.id, label: floor.name, parent: site.sites.find((entry) => entry.id === floor.siteId)?.name });
    for (const zone of zones) if (zoneIds.has(zone.id)) options.push({ kind: 'zone', id: zone.id, label: zone.name });
    for (const camera of permitted) options.push({ kind: 'camera', id: camera.id, label: displayResourceName(camera.name, 'camera', locale), parent: agents.find((entry) => entry.id === camera.agentId)?.name });
    return options;
  }, [inventory.cameras, agents, zones, site.sites, site.siteId, locale]);
  const rows = useMemo(() => data.rows.map((row) => {
    const camera = inventory.cameras.find((entry) => entry.id === row.cameraId)
      ?? inventory.cameras.filter((entry) => entry.cameraId === row.cameraId).filter((_entry, _index, matches) => matches.length === 1)[0];
    const floorId = camera?.agentId || row.floorId;
    const zoneId = camera?.zoneId || row.zoneId;
    return { ...row, cameraName: displayResourceName(camera?.name || row.cameraName, 'camera', locale),
      siteId: camera?.site || row.siteId, floorId, floorName: agents.find((entry) => entry.id === floorId)?.name || row.floorName,
      zoneId, zoneName: zones.find((entry) => entry.id === zoneId)?.name || row.zoneName };
  }), [data.rows, inventory.cameras, agents, zones, locale]);
  const linkedRow = linkedParent && !data.loading && !data.previousFilters && !data.error && !data.detailLoading && !data.detailError
    ? resolveLinkedIncident(rows, data.detail, filters.alertId!, linkedParent, site.siteId) : null;
  const displayedRows = linkedParent ? (linkedRow ? [linkedRow] : []) : rows;
  const selected = displayedRows.find((row) => alertKey(row) === selectedId) ?? displayedRows[0] ?? null;
  useEffect(() => {
    if (selected && alertKey(selected) !== selectedId) setSelectedId(alertKey(selected));
    if (!linkedParent && selected?.incidentId !== detailId) setDetailId(selected?.incidentId);
  }, [selected, selectedId, detailId, linkedParent]);
  useEffect(() => {
    if (!ready || !site.ready) return;
    rememberAlertsUrl(scope, workspaceSearch(effectiveFilters));
  }, [effectiveFilters, ready, scope, site.ready]);
  const updateFilters = useCallback((patch: Partial<WorkspaceFilters>, replace = false) => {
    const next: WorkspaceFilters = replace ? { windowMs: 7_200_000, ...patch } : { ...filters, ...patch, alertId: undefined, incidentId: undefined };
    if ('siteId' in patch) site.setSiteId(patch.siteId || 'all');
    else next.siteId = site.siteId === 'all' ? undefined : site.siteId;
    const nextSearch = workspaceSearch(next);
    setFilters(next); setSelectedId(undefined);
    navigationSearch.current = nextSearch; pendingSearch.current = nextSearch;
    const target = (nextSearch ? `${pathname}?${nextSearch}` : pathname) as Route;
    if (Object.keys(patch).length === 1 && 'query' in patch) router.replace(target, { scroll: false });
    else router.push(target, { scroll: false });
  }, [filters, site.siteId, site.setSiteId, pathname, router]);
  const reset = () => updateFilters({ windowMs: 7_200_000, siteId: undefined }, true);

  if (data.forbidden) return <AccessDeniedState title={w('accessTitle')} message={w('accessMessage')} />;
  const linkedUnavailable = linkedParent && !data.loading && !data.detailLoading && !linkedRow;
  const scopeWarning = linkedUnavailable ? (locale.startsWith('ar') ? 'التنبيه المرتبط غير متاح.' : 'Linked alert is unavailable.') : site.invalidSite && !filters.alertId ? w('siteUnavailable', { id: site.siteId })
    : !filters.alertId && !cameraScope.available && !inventory.loading ? w('scopeCameraUnavailable', { id: filters.cameraId || filters.topologyId || '' }) : undefined;
  return <AlertsWorkspace data={{ ...data, rows: displayedRows, detail: selected?.incidentId === requestedDetailId ? data.detail : null }} filters={queryFilters} onFilters={updateFilters} onReset={reset}
    taxonomy={taxonomy} taxonomyTrusted={isTaxonomyTrusted} taxonomyLoading={taxonomyLoading} onTaxonomyChanged={refreshTaxonomy} topology={topology}
    selected={selected} onSelect={(row) => { setSelectedId(alertKey(row)); setDetailId(row.incidentId); }} scopeWarning={scopeWarning}
    linked={Boolean(filters.alertId)} onExitLinked={() => updateFilters({ alertId: undefined }, true)} />;
}
