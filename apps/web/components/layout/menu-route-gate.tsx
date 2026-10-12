'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { AccessDeniedState } from '@/components/access-denied-state';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import {
  getFirstEnabledTopLevelRoute,
  getFirstAllowedTopLevelRoute,
  isTopLevelMenuVisible,
  type TopLevelMenuId,
} from '@/lib/menu-config';
import { useMenuConfig } from '@/components/providers/menu-config-provider';

export function MenuRouteGate({
  children,
  menuId,
}: {
  children: React.ReactNode;
  menuId: TopLevelMenuId;
}) {
  const t = useTranslations('common.menuRouteGate');
  const router = useRouter();
  const { status } = useSession();
  const menuConfig = useMenuConfig();
  const { access, loading } = useEffectiveAccess();
  const firstAllowedRoute = React.useMemo(
    () => getFirstAllowedTopLevelRoute(menuConfig, access),
    [access, menuConfig],
  );
  const firstEnabledRoute = React.useMemo(
    () => getFirstEnabledTopLevelRoute(menuConfig),
    [menuConfig],
  );
  const redirectRoute = firstAllowedRoute ?? firstEnabledRoute;
  // Hold children until access resolves so denied screens cannot start requests on mount.
  const permitted = React.useMemo(
    () => isTopLevelMenuVisible(menuConfig, access, menuId),
    [access, menuConfig, menuId],
  );

  React.useEffect(() => {
    if (status !== 'authenticated') {
      return;
    }
    if (loading || permitted) {
      return;
    }
    if (!redirectRoute) {
      return;
    }
    router.replace(redirectRoute);
  }, [loading, permitted, redirectRoute, router, status]);

  if (status !== 'authenticated' || loading) {
    return null;
  }

  if (permitted) {
    return <>{children}</>;
  }

  if (redirectRoute) {
    return null;
  }

  return (
    <AccessDeniedState
      title={t('title')}
      message={t('message', { tenant: menuConfig.tenant })}
      actionLabel={t('returnToLogin')}
      actionHref="/login"
    />
  );
}
