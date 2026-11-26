import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { NextRequest } from 'next/server';
import { IamPage } from '@/components/iam/iam-page';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { hasDirectAccess } from '@/lib/access-control';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { isLocale } from '@/lib/i18n';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function TicketingStaffGroupsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  // Set only after the matching Staff Groups IAM and Gateway owners are qualified on the target.
  const tenant = process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT?.trim();
  if (!tenant || !isLocale(locale)) notFound();

  const incoming = await headers();
  const auth = await requireRequestAuth(new NextRequest(`https://veyviz.internal/${locale}/dashboard/ticketing/staff-groups`, { headers: incoming }));
  if (!('accessToken' in auth) || auth.tenant !== tenant || !auth.subject) notFound();

  const access = await fetch(`${resolveCoreApiBase()}/api/iam/me`, {
    headers: { Authorization: `Bearer ${auth.accessToken}` }, cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).then(response => response.ok ? response.json() : null).catch(() => null);
  if (access?.tenant?.realm !== tenant || access?.principalType !== 'user' ||
      !Array.isArray(access?.principalIds) || !access.principalIds.includes(auth.subject) ||
      !Array.isArray(access?.permissions) || !hasDirectAccess(access, { all: ['iam.bindings.read'] })) notFound();

  const allowManagement = process.env.VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT === 'true' &&
    hasDirectAccess(access, { all: ['iam.roles.write'] });
  return <MenuRouteGate menuId="iam">
    <IamPage staffGroupsOnly staffGroupsDeployment={{ enabled: true, tenantId: tenant, allowManagement }} />
  </MenuRouteGate>;
}
