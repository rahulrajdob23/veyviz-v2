'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { useSession } from 'next-auth/react';
import { readLinkedIncidentEvent, readLinkedTaskCapabilities } from '@/lib/operations-ledger';
import { Link, useRouter } from '@/i18n/navigation';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { IncidentTaskContextResultSchema } from '@veyviz/contracts/dist/incident-task-context-v1';
import { z } from 'zod';

export function IncidentTaskEntry({ incidentId, incidentSiteId, owner }: { incidentId: string; incidentSiteId?: string; owner: string }) {
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const locale = useLocale();
  const { data: session } = useSession();
  const router = useRouter();
  const allowed = Boolean(scope && !loading && !error && hasAccess(access, { all: ['alerts.alerts.read', 'operations.ledger.read', 'operations.events.review'] }) &&
    (site.siteId === 'all' || (site.ready && site.siteId === incidentSiteId)));
  const authority = JSON.stringify([scope, access, site.siteId, incidentId, owner, allowed, session?.tenant]);
  const lifetime = useRef({ authority, generation: 0 });
  if (lifetime.current.authority !== authority) lifetime.current = { authority, generation: lifetime.current.generation + 1 };
  const key = JSON.stringify([authority, lifetime.current.generation]);
  const current = useRef(key); current.current = key;
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ key: string; pending?: boolean; error?: boolean; configurationRequired?: boolean; task?: { state: string; assignee?: string; backup?: string; actions: string[]; available: boolean } } | null>(null);
  useEffect(() => () => request.current?.abort(), [key]);
  const visible = state?.key === key ? state : null;
  async function open(showStatus = false) {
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
      const result = IncidentTaskContextResultSchema.parse(await response.json());
      if (controller.signal.aborted || current.current !== requestKey) return;
      if (!result.available) {
        if (result.reason === 'configuration_required') { setState({ key: requestKey, configurationRequired: true }); return; }
        throw new Error('Unavailable');
      }
      if (showStatus) {
        const tenant = session?.tenant?.trim(); if (!tenant) throw new Error('Unavailable');
        const [event, capabilities] = await Promise.all([
          readLinkedIncidentEvent(scope, result.eventId, tenant, site.siteId, controller.signal),
          readLinkedTaskCapabilities(scope, result.eventId, controller.signal),
        ]);
        if (controller.signal.aborted || current.current !== requestKey) return;
        const state = z.string().trim().min(1).max(100).safeParse(event.task?.state);
        const ids = [event.task?.assigneeId, event.task?.backupId].filter((id): id is string => typeof id === 'string' && id.length > 0);
        const labels = z.array(z.object({ id: z.string().min(1).max(200), label: z.string().trim().min(1).max(200) }).strict()).max(2).safeParse(event.taskLabels);
        const validLabels = labels.success && new Set(labels.data.map(item => item.id)).size === labels.data.length && labels.data.every(item => ids.includes(item.id) && !ids.includes(item.label)) ? labels.data : [];
        const label = (id?: string) => id && ids.filter(value => value === id).length === 1 ? validLabels.find(item => item.id === id)?.label : undefined;
        setState({ key: requestKey, task: { state: state.success ? state.data : '',
          assignee: label(event.task?.assigneeId), backup: label(event.task?.backupId),
          available: capabilities.available, actions: capabilities.actions.map(item => item.action) } });
        return;
      }
      const siteQuery = site.siteId === 'all' ? '' : `&siteId=${encodeURIComponent(site.siteId)}`;
      router.push(`/operations-ledger?eventId=${encodeURIComponent(result.eventId)}${siteQuery}`);
    } catch {
      if (!controller.signal.aborted && current.current === requestKey) setState({ key: requestKey, error: true });
    }
  }
  if (!allowed) return null;
  return <div><button type="button" disabled={Boolean(visible?.pending)} onClick={() => void open()}>
    {locale.startsWith('ar') ? 'فتح سياق استجابة الموظفين' : 'Open staff response'}</button>
    <button type="button" disabled={Boolean(visible?.pending)} onClick={() => void open(true)}>
      {locale.startsWith('ar') ? 'عرض حالة استجابة الموظفين' : 'Show staff response status'}</button>
    {visible?.task && <div>
      <p>{locale.startsWith('ar') ? 'حالة المهمة' : 'Task state'}: {visible.task.state || (locale.startsWith('ar') ? 'غير متاح' : 'Unavailable')}</p>
      <p>{locale.startsWith('ar') ? 'المسؤول' : 'Responsible person'}: {visible.task.assignee || (locale.startsWith('ar') ? 'غير متاح' : 'Unavailable')}</p>
      <p>{locale.startsWith('ar') ? 'البديل' : 'Backup'}: {visible.task.backup || (locale.startsWith('ar') ? 'غير متاح' : 'Unavailable')}</p>
      <p>{locale.startsWith('ar') ? 'الإجراءات المسموح بها' : 'Permitted actions'}: {visible.task.available && visible.task.actions.length ? visible.task.actions.join(', ') : (locale.startsWith('ar') ? 'غير متاح' : 'Unavailable')}</p>
    </div>}
    {visible?.configurationRequired && <div role="status"><p>{locale.startsWith('ar') ? 'يجب إعداد استجابة الموظفين أولاً.' : 'Staff response must be configured first.'}</p>
      {access?.roles?.includes('admin') && hasAccess(access, { all: ['alerts.response_policies.read', 'alerts.response_policies.configure'] }) &&
        <Link href="/alerts/response-policies">{locale.startsWith('ar') ? 'إعداد سياسة الاستجابة' : 'Configure response policy'}</Link>}
    </div>}
    {visible?.error && <p role="alert">{locale.startsWith('ar') ? 'سياق الاستجابة غير متاح.' : 'Staff response is unavailable.'}</p>}</div>;
}
