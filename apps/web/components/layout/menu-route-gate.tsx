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

  React.useEffect(() => {
    if (status !== 'authenticated') {
      return;
    }
    if (menuConfig.topLevel[menuId]) {
      return;
    }
    if (loading || !redirectRoute) {
      return;
    }
    router.replace(redirectRoute);
  }, [loading, menuConfig, menuId, redirectRoute, router, status]);

  if (status !== 'authenticated' || menuConfig.topLevel[menuId]) {
    return <>{children}</>;
  }

  if (loading && !redirectRoute) {
    return null;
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
