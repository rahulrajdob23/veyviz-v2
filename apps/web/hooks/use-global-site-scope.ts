'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { buildEffectiveAccessScope, EFFECTIVE_ACCESS_CACHE_TTL_MS, peekEffectiveAccessCache } from '@/components/providers/effective-access-cache';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { stripLocaleFromPathname } from '@/lib/i18n';
import { resolveGlobalSiteId, useFiltersStore } from '@/store/filters';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';

export function useGlobalSiteScope() {
  const searchParams = useSearchParams();
  const path = stripLocaleFromPathname(usePathname());
  const { data: session } = useSession();
  const { access, loading, error } = useEffectiveAccess();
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
  const scopedRead = path === '/alerts' ? 'alerts.alerts.read'
    : path === '/operations-ledger' ? 'operations.ledger.read' : undefined;
  const subject = session?.subject?.trim();
  const explicitSites = [...(searchParams?.getAll('siteId') ?? []), ...(searchParams?.getAll('site') ?? [])];

  // The unfiltered owner routes enforce camera scope themselves. They need no inventory grant.
  const scopedAll = ownsAuthority && !authorityReady && siteId === 'all' &&
    explicitSites.every(value => value === 'all') && scopedRead && session &&
    !loading && !error && access?.principalType === 'user' &&
    access.tenant?.realm === session.tenant?.trim() && subject && access.principalIds.includes(subject) &&
    access.scopedPermissions?.includes(scopedRead) &&
    !hasAccess(access, { any: ['topology.sites.read', 'camera.registry.read'] });
  const accessSnapshot = scopedAll && session ? peekEffectiveAccessCache(buildEffectiveAccessScope(session)) : null;
  const currentScopedAll = Boolean(accessSnapshot && !accessSnapshot.promise && accessSnapshot.access === access &&
    Date.now() - accessSnapshot.fetchedAt <= EFFECTIVE_ACCESS_CACHE_TTL_MS);
  const ready = (authorityReady && !invalidSite) || currentScopedAll;

  useEffect(() => {
    if (ready && explicitSiteId !== null && siteId !== rememberedSiteId) setSiteId(siteId);
  }, [explicitSiteId, rememberedSiteId, setSiteId, siteId, ready]);

  return { siteId, requestSiteId: siteId === 'all' ? undefined : siteId,
    hasExplicitSite: explicitSiteId !== null, setSiteId, registerSiteChangeGuard, sites, ready, invalidSite };
}
