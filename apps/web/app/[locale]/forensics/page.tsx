'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo } from 'react';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { ForensicsWorkspace } from '@/components/forensics/forensics-workspace';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useWatchlist } from '@/hooks/use-mock-data';
import {
  FORENSICS_NAV_ACCESS,
  FORENSICS_SEARCH_ACCESS,
  WATCHLIST_MANAGEMENT_ACCESS,
  WATCHLIST_READ_ACCESS,
  hasAccess,
} from '@/lib/access-control';
import { getFirstAllowedTopLevelRoute, getFirstEnabledTopLevelRoute } from '@/lib/menu-config';
import { useRouter } from '@/i18n/navigation';

export default function ForensicsPage() {
  const t = useTranslations('forensics.page');
  const router = useRouter();
  const menuConfig = useMenuConfig();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const { people, matches, summary, loading, error, refetch } = useWatchlist();

  const watchlistReadable = hasAccess(access, WATCHLIST_READ_ACCESS);
  const canManageWatchlist =
    menuConfig.forensicsFeatures.watchlistManagement &&
    hasAccess(access, WATCHLIST_MANAGEMENT_ACCESS);
  const canExecuteSearch =
    menuConfig.forensicsFeatures.search && hasAccess(access, FORENSICS_SEARCH_ACCESS);
  const canReadSearch =
    menuConfig.forensicsFeatures.search && hasAccess(access, FORENSICS_NAV_ACCESS);
  const tenantFeaturesEnabled =
    menuConfig.forensicsFeatures.search || menuConfig.forensicsFeatures.watchlistManagement;
  const redirectRoute = useMemo(
    () =>
      getFirstAllowedTopLevelRoute(menuConfig, access) ?? getFirstEnabledTopLevelRoute(menuConfig),
    [access, menuConfig],
  );

  useEffect(() => {
    if (accessLoading) {
      return;
    }
    const hasFeatureAccess = watchlistReadable || canManageWatchlist || canReadSearch;
    if ((!tenantFeaturesEnabled || !hasFeatureAccess) && redirectRoute) {
      router.replace(redirectRoute);
    }
  }, [
    accessLoading,
    canReadSearch,
    canManageWatchlist,
    redirectRoute,
    router,
    tenantFeaturesEnabled,
    watchlistReadable,
  ]);

  if (accessLoading) {
    return null;
  }

  if (!tenantFeaturesEnabled && !redirectRoute) {
    return (
      <MenuRouteGate menuId="forensics">
        <AccessDeniedState title={t('notEnabled.title')} message={t('notEnabled.message')} />
      </MenuRouteGate>
    );
  }

  if (!watchlistReadable && !canReadSearch && !redirectRoute) {
    return (
      <MenuRouteGate menuId="forensics">
        <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="forensics">
      <ForensicsWorkspace
        people={people}
        matches={matches}
        summary={summary ?? null}
        loading={loading}
        error={error}
        refetch={refetch}
        canExecuteSearch={canExecuteSearch}
        canManageWatchlist={canManageWatchlist}
        searchFeatureEnabled={menuConfig.forensicsFeatures.search}
      />
    </MenuRouteGate>
  );
}
