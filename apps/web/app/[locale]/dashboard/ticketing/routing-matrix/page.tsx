import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { NextRequest } from 'next/server';
import { LiveTicketRoutingMatrix } from '@/components/alerts/response-policy/live-ticket-routing-matrix';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { hasAccess } from '@/lib/access-control';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { isLocale } from '@/lib/i18n';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function TicketingRoutingMatrixPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const tenant = process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT?.trim();
  if (!tenant || !isLocale(locale)) notFound();

  const incoming = await headers();
  const auth = await requireRequestAuth(new NextRequest(`https://veyviz.internal/${locale}/dashboard/ticketing/routing-matrix`, { headers: incoming }));
  if (!('accessToken' in auth) || auth.tenant !== tenant || !auth.subject ||
      !auth.roles.some(role => role === 'admin' || role === 'viewer')) notFound();

  const access = await fetch(`${resolveCoreApiBase()}/api/iam/me`, {
    headers: { Authorization: `Bearer ${auth.accessToken}` }, cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).then(response => response.ok ? response.json() : null).catch(() => null);
  if (access?.tenant?.realm !== tenant || access?.principalType !== 'user' ||
      !Array.isArray(access?.principalIds) || !access.principalIds.includes(auth.subject) ||
      !Array.isArray(access?.permissions) ||
      (access.scopedPermissions !== undefined && !Array.isArray(access.scopedPermissions)) ||
      !hasAccess(access, { all: ['alerts.response_policies.read', 'alerts.response_policies.configure'] })) notFound();

  return <MenuRouteGate menuId="dashboard">
    <LiveTicketRoutingMatrix tenantId={tenant} principalId={auth.subject} locale={locale} dedicatedRoute />
  </MenuRouteGate>;
}
