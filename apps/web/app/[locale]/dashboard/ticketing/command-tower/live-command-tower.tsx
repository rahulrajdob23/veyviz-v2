'use client';

import { useId, useMemo, useState } from 'react';
import { useLocale } from 'next-intl';
import { useSession } from 'next-auth/react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess, OPERATIONS_LEDGER_NAV_ACCESS } from '@/lib/access-control';
import { TicketCommandTowerSite, type TicketCommandTowerPortfolioProps } from '@/components/operations-ledger/ticket-command-tower-portfolio';
import { createCommandTowerReader } from './command-tower-reader';

export type CommandTowerReader = Pick<TicketCommandTowerPortfolioProps, 'readDrilldown' | 'read' | 'transition'>;

export function LiveCommandTower({ tenantId, actorId, reader, gatewayReadsEnabled, gatewayActionsEnabled }: {
  tenantId: string;
  actorId: string;
  reader?: CommandTowerReader;
  gatewayReadsEnabled?: boolean;
  gatewayActionsEnabled?: boolean;
}) {
  const locale = useLocale();
  const rtl = locale.startsWith('ar');
  const t = (en: string, ar: string) => rtl ? ar : en;
  const headingId = useId();
  const { data: session, status } = useSession();
  const scope = useAuthenticatedScope();
  const activeReader = useMemo(() => reader ?? (scope && gatewayReadsEnabled === true
    ? createCommandTowerReader(scope, tenantId, gatewayActionsEnabled === true) : null),
  [gatewayActionsEnabled, gatewayReadsEnabled, reader, scope, tenantId]);
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const [to, setTo] = useState(Date.now);
  const canRead = scope && status === 'authenticated' && session?.tenant === tenantId &&
    session.subject === actorId && access?.tenant?.realm === tenantId &&
    access.principalType === 'user' && access.principalIds.includes(actorId) &&
    hasAccess(access, OPERATIONS_LEDGER_NAV_ACCESS);
  const selected = site.ready && site.sites.find(option => option.id === site.requestSiteId);
  const authorityKey = JSON.stringify([scope, access, selected && selected.id, gatewayActionsEnabled === true]);
  return <section dir={rtl ? 'rtl' : 'ltr'} aria-labelledby={headingId} className="space-y-4">
    <h1 id={headingId} className="text-xl font-bold tracking-tight">{t('Command Tower', 'برج القيادة')}</h1>
    {loading || status === 'loading' ? <p role="status">{t('Checking access…', 'جارٍ التحقق من الصلاحيات…')}</p> :
      error || !canRead ? <p role="alert">{t('Command Tower access is unavailable.', 'الوصول إلى برج القيادة غير متاح.')}</p> :
      !activeReader ? <p role="status">{t('The live ticket service is unavailable.', 'خدمة التذاكر المباشرة غير متاحة.')}</p> :
      !selected ? <p role="status">{t('Select an available site to view its tickets.', 'اختر موقعًا متاحًا لعرض تذاكره.')}</p> :
      <TicketCommandTowerSite key={authorityKey} {...activeReader} authorityKey={authorityKey} canRead liveLayout
        transition={gatewayActionsEnabled === true ? activeReader.transition : undefined}
        tenantId={tenantId} siteId={selected.id} siteLabel={selected.name} locale={locale}
        from={to - 24 * 60 * 60 * 1000} to={to} onRefreshWindow={() => setTo(Date.now())} />}
  </section>;
}
