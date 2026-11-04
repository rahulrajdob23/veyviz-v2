'use client';
import { useLocale } from 'next-intl';
import { useSession } from 'next-auth/react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { OperationsLedgerWorkspace } from './operations-ledger-workspace';

export function LinkedIncidentTask({ eventId }: { eventId: string | string[] }) {
  const { access, loading, error } = useEffectiveAccess();
  const scope = useAuthenticatedScope(); const site = useGlobalSiteScope();
  const { data: session, status } = useSession(); const locale = useLocale();
  const valid = typeof eventId === 'string' && eventId.trim().length > 0 && eventId.length <= 200 && !['.', '..'].includes(eventId);
  const allowed = valid && scope && status === 'authenticated' && session?.tenant?.trim() && !loading && !error &&
    hasAccess(access, { all: ['operations.ledger.read', 'operations.events.review'] }) && (site.siteId === 'all' || site.ready);
  if (!allowed) return <p role="alert">{locale.startsWith('ar') ? 'سياق الاستجابة غير متاح.' : 'Staff response is unavailable.'}</p>;
  return <OperationsLedgerWorkspace key={JSON.stringify([scope, access, site.siteId, eventId])}
    linkedEvent={{ id: eventId as string, scope: scope as string, tenant: session!.tenant!.trim(), siteId: site.siteId }} />;
}
