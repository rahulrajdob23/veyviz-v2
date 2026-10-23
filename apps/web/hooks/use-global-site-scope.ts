'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { resolveGlobalSiteId, useFiltersStore } from '@/store/filters';

export function useGlobalSiteScope() {
  const searchParams = useSearchParams();
  const explicitSiteId = searchParams?.get('siteId') ?? searchParams?.get('site') ?? null;
  const rememberedSiteId = useFiltersStore((state) => state.siteId);
  const setSiteId = useFiltersStore((state) => state.setSiteId);
  const registerSiteChangeGuard = useFiltersStore((state) => state.registerSiteChangeGuard);
  const siteId = resolveGlobalSiteId(explicitSiteId, rememberedSiteId);

  useEffect(() => {
    if (explicitSiteId !== null && siteId !== rememberedSiteId) setSiteId(siteId);
  }, [explicitSiteId, rememberedSiteId, setSiteId, siteId]);

  return { siteId, requestSiteId: siteId === 'all' ? undefined : siteId,
    hasExplicitSite: explicitSiteId !== null, setSiteId, registerSiteChangeGuard };
}
