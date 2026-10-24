'use client';

import * as React from 'react';
import { useLocale } from 'next-intl';
import { unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import { useInventoryCameras, useSites } from '@/hooks/use-mock-data';
import { useFiltersStore, type SiteOption } from '@/store/filters';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';

export function useGlobalSiteOptionsSync(options?: { enabled?: boolean; resetKey?: string }) {
  const locale = useLocale();
  const enabled = options?.enabled ?? true;
  const scope = useAuthenticatedScope();
  const { sites, loading, error, updatedAt, stale, refetch: refetchSites } = useSites({ enabled });
  const { cameras, loading: camerasLoading, error: camerasError, updatedAt: camerasUpdatedAt,
    stale: camerasStale, registryComplete, refetch: refetchCameras } = useInventoryCameras({ enabled, includeLiveStatus: false });
  const sitesReady = Boolean(scope && !loading && !error && updatedAt && !stale);
  const registryReady = Boolean(scope && !camerasLoading && !camerasError && camerasUpdatedAt &&
    !camerasStale && registryComplete);
  const setSiteAuthority = useFiltersStore((state) => state.setSiteAuthority);
  const resetSiteFilter = useFiltersStore((state) => state.resetSiteFilter);

  React.useEffect(() => {
    if (!enabled) {
      resetSiteFilter();
    }
  }, [enabled, resetSiteFilter]);

  React.useEffect(() => {
    resetSiteFilter();
  }, [options?.resetKey, resetSiteFilter]);

  const siteOptions = React.useMemo(() => {
    const map = new Map<string, SiteOption>();
    (sitesReady ? sites : []).forEach((site) => {
      if (!site.id) {
        return;
      }
      map.set(site.id, { id: site.id, name: site.name, registered: true, status: site.status });
    });
    (registryReady ? cameras : []).forEach((camera) => {
      const siteId = camera.site?.trim();
      if (camera.permitted === false || !siteId || map.has(siteId)) {
        return;
      }
      map.set(siteId, { id: siteId, name: unavailableLabel('site', locale), registered: false });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [cameras, registryReady, sites, sitesReady, locale]);

  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    setSiteAuthority(scope, siteOptions, sitesReady || registryReady);
  }, [enabled, scope, setSiteAuthority, siteOptions, sitesReady, registryReady]);

  return { error: sitesReady || registryReady ? null : error ?? camerasError,
    refetch: () => { void refetchSites(); void refetchCameras(); } };

}
