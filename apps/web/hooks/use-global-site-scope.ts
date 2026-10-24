'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { resolveGlobalSiteId, useFiltersStore } from '@/store/filters';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';

export function useGlobalSiteScope() {
  const searchParams = useSearchParams();
  const scope = useAuthenticatedScope();
  const explicitSiteId = searchParams?.get('siteId') ?? searchParams?.get('site') ?? null;
  const authority = useFiltersStore();
  const ownsAuthority = Boolean(scope && authority.authorityScope === scope);
  const rememberedSiteId = ownsAuthority ? authority.siteId : 'all';
  const setSiteId = useFiltersStore((state) => state.setSiteId);
  const registerSiteChangeGuard = useFiltersStore((state) => state.registerSiteChangeGuard);
  const siteId = resolveGlobalSiteId(explicitSiteId, rememberedSiteId);
  const sites = ownsAuthority ? authority.sites : [];
  const authorityReady = ownsAuthority && authority.authorityReady;
  const invalidSite = authorityReady && siteId !== 'all' && !sites.some(site => site.id === siteId);
  const ready = authorityReady && !invalidSite;

  useEffect(() => {
    if (ready && explicitSiteId !== null && siteId !== rememberedSiteId) setSiteId(siteId);
  }, [explicitSiteId, rememberedSiteId, setSiteId, siteId, ready]);

  return { siteId, requestSiteId: siteId === 'all' ? undefined : siteId,
    hasExplicitSite: explicitSiteId !== null, setSiteId, registerSiteChangeGuard, sites, ready, invalidSite };
}
