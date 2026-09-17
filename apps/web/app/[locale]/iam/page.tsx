'use client';

import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { IamPage } from '@/components/iam/iam-page';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { IAM_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';

export default function IamRoute() {
  const { status } = useSession();
  const { access, loading } = useEffectiveAccess();
  const t = useTranslations('iam.route.accessDenied');
  const canAccessIam = hasAccess(access, IAM_NAV_ACCESS);

  if (status === 'loading' || loading) return null;

  if (status === 'authenticated' && !canAccessIam) {
    return (
      <MenuRouteGate menuId="iam">
        <AccessDeniedState
          title={t('title')}
          message={t('message')}
          actionLabel={t('action')}
          actionHref="/"
        />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="iam">
      <IamPage />
    </MenuRouteGate>
  );
}
