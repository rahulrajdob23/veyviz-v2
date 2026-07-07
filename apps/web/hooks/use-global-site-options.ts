'use client';

import * as React from 'react';
import { useInventoryCameras, useSites } from '@/hooks/use-mock-data';
import { useFiltersStore } from '@/store/filters';

export function useGlobalSiteOptionsSync(options?: { enabled?: boolean; resetKey?: string }) {
  const enabled = options?.enabled ?? true;
  const { sites } = useSites({ enabled });
  const { cameras } = useInventoryCameras({ enabled });
  const selectedSiteId = useFiltersStore((state) => state.siteId);
  const setSiteId = useFiltersStore((state) => state.setSiteId);
  const setSiteOptions = useFiltersStore((state) => state.setSiteOptions);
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
    const map = new Map<string, { id: string; name: string; registered: boolean }>();
    sites.forEach((site) => {
      if (!site.id) {
        return;
      }
      map.set(site.id, { id: site.id, name: site.name, registered: true });
    });
    cameras.forEach((camera) => {
      const siteId = camera.site?.trim();
      if (!siteId || map.has(siteId)) {
        return;
      }
      map.set(siteId, { id: siteId, name: siteId, registered: false });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [cameras, sites]);

  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    setSiteOptions(siteOptions);
  }, [enabled, setSiteOptions, siteOptions]);

  React.useEffect(() => {
    if (!enabled || selectedSiteId === 'all' || siteOptions.length === 0) {
      return;
    }
    if (!siteOptions.some((site) => site.id === selectedSiteId)) {
      setSiteId('all');
    }
  }, [enabled, selectedSiteId, setSiteId, siteOptions]);
}
