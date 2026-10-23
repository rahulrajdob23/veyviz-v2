'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { AccessDeniedState } from '@/components/access-denied-state';
import { useEffectiveAccessContext } from '@/components/providers/effective-access-provider';
import { Button } from '@/components/ui/button';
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
  const { access, loading, error, refresh } = useEffectiveAccessContext();
  // A refresh can expose cached permissions before its request finishes.
  const [retrying, setRetrying] = React.useState(false);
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
    if (loading || error || retrying || permitted) {
      return;
    }
    if (!redirectRoute) {
      return;
    }
    router.replace(redirectRoute);
  }, [error, loading, permitted, redirectRoute, retrying, router, status]);

  if (status !== 'authenticated' || loading) {
    return null;
  }

  if (error || retrying) {
    return (
      <div className="grid min-h-[65vh] place-items-center px-6">
        <div role="alert" className="w-full max-w-xl rounded-2xl border border-border bg-card p-8 text-center">
          <h1 className="mb-2 text-xl font-semibold">{t('accessUnavailableTitle')}</h1>
          <p className="text-muted-foreground mb-6 text-sm">{t('accessUnavailableMessage')}</p>
          <Button
            disabled={retrying}
            onClick={async () => {
              setRetrying(true);
              try {
                await refresh();
              } finally {
                setRetrying(false);
              }
            }}
          >
            {t('retryAccess')}
          </Button>
        </div>
      </div>
    );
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
