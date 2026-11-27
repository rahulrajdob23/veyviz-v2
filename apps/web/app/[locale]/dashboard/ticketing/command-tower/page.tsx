import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { NextRequest } from 'next/server';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { hasAccess, OPERATIONS_LEDGER_NAV_ACCESS } from '@/lib/access-control';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { isLocale } from '@/lib/i18n';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { LiveCommandTower } from './live-command-tower';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function CommandTowerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED !== 'true' || !isLocale(locale)) notFound();

  const incoming = await headers();
  const auth = await requireRequestAuth(new NextRequest(
    `https://veyviz.internal/${locale}/dashboard/ticketing/command-tower`, { headers: incoming },
  ));
  if (!('accessToken' in auth) || !auth.tenant || !auth.subject || auth.authMode === 'local-e2e') notFound();

  const access = await fetch(`${resolveCoreApiBase()}/api/iam/me`, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).then(response => response.ok ? response.json() : null).catch(() => null);
  if (access?.tenant?.realm !== auth.tenant || access?.principalType !== 'user' ||
      !Array.isArray(access?.principalIds) || !access.principalIds.includes(auth.subject) ||
      !Array.isArray(access?.permissions) ||
      (access.scopedPermissions !== undefined && !Array.isArray(access.scopedPermissions)) ||
      !hasAccess(access, OPERATIONS_LEDGER_NAV_ACCESS)) notFound();

  return <MenuRouteGate menuId="operationsLedger">
    <LiveCommandTower tenantId={auth.tenant} actorId={auth.subject} gatewayReadsEnabled
      gatewayActionsEnabled={process.env.VEYVIZ_COMMAND_TOWER_ACTIONS_ENABLED === 'true'} />
  </MenuRouteGate>;
}
