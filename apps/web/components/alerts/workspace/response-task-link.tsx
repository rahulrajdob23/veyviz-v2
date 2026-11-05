'use client';
import { useSession } from 'next-auth/react';
import { useRouter } from '@/i18n/navigation';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';

export function ResponseTaskLink({ eventId, locale }: { eventId: string; locale: string }) {
  const scope = useAuthenticatedScope(), { access, loading, error } = useEffectiveAccess(), site = useGlobalSiteScope();
  const { data: session, status } = useSession(), router = useRouter();
  const valid = eventId.trim().length > 0 && eventId === eventId.trim() && eventId.length <= 200 && !['.', '..'].includes(eventId);
  const allowed = valid && scope && status === 'authenticated' && session?.tenant?.trim() && !loading && !error &&
    hasAccess(access, { all: ['operations.ledger.read', 'operations.events.review'] }) && (site.siteId === 'all' || site.ready);
  if (!allowed) return null;
  return <button type="button" onClick={() => {
    const siteQuery = site.siteId === 'all' ? '' : `&siteId=${encodeURIComponent(site.siteId)}`;
    router.push(`/operations-ledger?eventId=${encodeURIComponent(eventId)}${siteQuery}`);
  }}>{locale.startsWith('ar') ? 'فتح مهمة استجابة الموظفين' : 'Open staff task'}</button>;
}
