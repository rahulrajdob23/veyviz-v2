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
  // THE DOOR NOW ASKS THE SAME QUESTION THE SIDEBAR ASKS, which it did not before: it read
  // `menuConfig.topLevel[menuId]` alone and ignored the permission matcher entirely, while
  // `isTopLevelMenuVisible` is config AND matcher. So a page whose sidebar entry was correctly
  // hidden still RENDERED when its URL was typed, and failed later as a wall of 403s from its own
  // API calls -- Operations Ledger, Service Clients and Redis Publishers all reach a customer that
  // way today. Refusing at the boundary is the difference between "you do not have this" and a
  // screen that looks broken.
  //
  // `loading` is respected rather than folded in: `hasAccess(null, matcher)` is FALSE, so deciding
  // before the summary arrives would bounce every user off every page on first paint. Undecided
  // renders the children, exactly as the config-only version did.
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

  if (status !== 'authenticated' || loading || permitted) {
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
