'use client';

import * as React from 'react';
import { useLocale } from 'next-intl';
import { unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import { useInventoryCameras, useSites } from '@/hooks/use-mock-data';
import { useFiltersStore, type SiteOption } from '@/store/filters';

export function useGlobalSiteOptionsSync(options?: { enabled?: boolean; resetKey?: string }) {
  const locale = useLocale();
  const enabled = options?.enabled ?? true;
  const { sites } = useSites({ enabled });
  const { cameras } = useInventoryCameras({ enabled });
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
    const map = new Map<string, SiteOption>();
    sites.forEach((site) => {
      if (!site.id) {
        return;
      }
      map.set(site.id, { id: site.id, name: site.name, registered: true, status: site.status });
    });
    cameras.forEach((camera) => {
      const siteId = camera.site?.trim();
      if (camera.permitted === false || !siteId || map.has(siteId)) {
        return;
      }
      map.set(siteId, { id: siteId, name: unavailableLabel('site', locale), registered: false });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [cameras, sites, locale]);

  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    setSiteOptions(siteOptions);
  }, [enabled, setSiteOptions, siteOptions]);

}
