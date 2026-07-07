'use client';

import { useSession } from 'next-auth/react';
import { IamPage } from '@/components/iam/iam-page';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { IAM_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';

export default function IamRoute() {
  const { status } = useSession();
  const { access, loading } = useEffectiveAccess();
  const canAccessIam = hasAccess(access, IAM_NAV_ACCESS);

  if (status === 'loading' || loading) return null;

  if (status === 'authenticated' && !canAccessIam) {
    return (
      <MenuRouteGate menuId="iam">
        <AccessDeniedState
          title="Access Control Access Denied"
          message="Your account does not have the permissions required to open Access Control."
          actionLabel="Return to dashboard"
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
