'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { z } from 'zod';

const resultSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }).strict(),
  z.object({ available: z.literal(true), eventId: z.string().trim().min(1).max(200) }).strict(),
]);

export function IncidentTaskEntry({ incidentId, incidentSiteId, owner }: { incidentId: string; incidentSiteId?: string; owner: string }) {
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const locale = useLocale();
  const router = useRouter();
  const allowed = Boolean(scope && !loading && !error && hasAccess(access, { all: ['alerts.alerts.read', 'operations.ledger.read', 'operations.events.review'] }) &&
    (site.siteId === 'all' || (site.ready && site.siteId === incidentSiteId)));
  const authority = JSON.stringify([scope, access, site.siteId, incidentId, owner, allowed]);
  const lifetime = useRef({ authority, generation: 0 });
  if (lifetime.current.authority !== authority) lifetime.current = { authority, generation: lifetime.current.generation + 1 };
  const key = JSON.stringify([authority, lifetime.current.generation]);
  const current = useRef(key); current.current = key;
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ key: string; pending?: boolean; error?: boolean } | null>(null);
  useEffect(() => () => request.current?.abort(), [key]);
  const visible = state?.key === key ? state : null;
  async function open() {
    if (!scope || !allowed || visible?.pending) return;
    const requestKey = key;
    const controller = new AbortController(); request.current?.abort(); request.current = controller;
    setState({ key: requestKey, pending: true });
    try {
      const storageKey = `incident-task-context:${JSON.stringify([scope, site.siteId, incidentId])}`;
      let commandId = sessionStorage.getItem(storageKey);
      if (!commandId) { commandId = crypto.randomUUID(); sessionStorage.setItem(storageKey, commandId); }
      const response = await authenticatedFetch(scope, '/web-api/operations-ledger/v1/incidents/task-context', {
        method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store', signal: controller.signal,
        body: JSON.stringify({ incidentId, commandId }),
      });
      if (!response.ok) throw new Error('Unavailable');
      const result = resultSchema.parse(await response.json());
      if (controller.signal.aborted || current.current !== requestKey) return;
      if (!result.available) throw new Error('Unavailable');
      const siteQuery = site.siteId === 'all' ? '' : `&siteId=${encodeURIComponent(site.siteId)}`;
      router.push(`/operations-ledger?eventId=${encodeURIComponent(result.eventId)}${siteQuery}`);
    } catch {
      if (!controller.signal.aborted && current.current === requestKey) setState({ key: requestKey, error: true });
    }
  }
  if (!allowed) return null;
  return <div><button type="button" disabled={Boolean(visible?.pending)} onClick={() => void open()}>
    {locale.startsWith('ar') ? 'فتح سياق استجابة الموظفين' : 'Open staff response'}</button>
    {visible?.error && <p role="alert">{locale.startsWith('ar') ? 'سياق الاستجابة غير متاح.' : 'Staff response is unavailable.'}</p>}</div>;
}
