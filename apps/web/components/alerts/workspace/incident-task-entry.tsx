'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { useSession } from 'next-auth/react';
import { Link, useRouter } from '@/i18n/navigation';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { IncidentTaskContextResultSchema, IncidentTaskStatusV2ResultSchema } from '@veyviz/contracts/dist/incident-task-context-v1';

export function IncidentTaskEntry({ incidentId, incidentSiteId, verifiedSiteId, verifiedCameraId, owner }: { incidentId: string; incidentSiteId?: string; verifiedSiteId?: string; verifiedCameraId?: string; owner: string }) {
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const locale = useLocale();
  const { data: session } = useSession();
  const router = useRouter();
  const allowed = Boolean(scope && !loading && !error && hasAccess(access, { all: ['alerts.alerts.read', 'operations.ledger.read', 'operations.events.review'] }) &&
    (site.ready && (site.siteId === 'all' || site.siteId === incidentSiteId)));
  const statusAllowed = Boolean(allowed && verifiedSiteId && verifiedCameraId && verifiedSiteId === incidentSiteId && (site.siteId === 'all' || site.siteId === verifiedSiteId));
  const authority = JSON.stringify([scope, access, site.siteId, incidentId, verifiedSiteId, verifiedCameraId, owner, allowed, statusAllowed, session?.tenant]);
  const lifetime = useRef({ authority, generation: 0 });
  if (lifetime.current.authority !== authority) lifetime.current = { authority, generation: lifetime.current.generation + 1 };
  const key = JSON.stringify([authority, lifetime.current.generation]);
  const current = useRef(key); current.current = key;
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ key: string; pending?: boolean; error?: boolean; configurationRequired?: boolean; observedAt?: number; task?: { state: string; assignee?: string; backup?: string; actions: string[]; available: boolean } } | null>(null);
  const [foreground, setForeground] = useState(false);
  useEffect(() => () => request.current?.abort(), [key]);
  useEffect(() => {
    let focused = document.hasFocus();
    const clear = () => { request.current?.abort(); request.current = null; setState(null); };
    const visibility = () => { const active = focused && document.visibilityState === 'visible'; setForeground(active); if (!active) clear(); };
    const blur = () => { focused = false; visibility(); };
    const focus = () => { focused = true; visibility(); };
    document.addEventListener('visibilitychange', visibility); window.addEventListener('blur', blur); window.addEventListener('focus', focus);
    visibility();
    return () => { document.removeEventListener('visibilitychange', visibility); window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); };
  }, []);
  const visible = state?.key === key ? state : null;
  async function open(showStatus = false) {
    if (!scope || !allowed || !foreground || document.visibilityState !== 'visible' || (showStatus && !statusAllowed) || visible?.pending) return;
    const requestKey = key;
    const controller = new AbortController(); request.current?.abort(); request.current = controller;
    setState({ key: requestKey, pending: true });
    try {
      const storageKey = `incident-task-context:${JSON.stringify([scope, site.siteId, incidentId])}`;
      let commandId = sessionStorage.getItem(storageKey);
      if (!commandId) { commandId = crypto.randomUUID(); sessionStorage.setItem(storageKey, commandId); }
      if (showStatus) {
        const tenant = session?.tenant?.trim(); if (!tenant || !verifiedSiteId || !verifiedCameraId) throw new Error('Unavailable');
        const response = await authenticatedFetch(scope, '/web-api/operations-ledger/v2/incidents/task-status', {
          method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store', signal: controller.signal,
          body: JSON.stringify({ incidentId, commandId }),
        });
        if (!response.ok) throw new Error('Unavailable');
        const result = IncidentTaskStatusV2ResultSchema.parse(await response.json());
        if (controller.signal.aborted || current.current !== requestKey) return;
        if (!result.available || result.tenantId !== tenant || result.siteId !== verifiedSiteId || result.registryId !== verifiedCameraId) throw new Error('Unavailable');
        setState({ key: requestKey, observedAt: Date.now(), task: { state: result.task.state, available: true, actions: result.actions.map(item => item.action) } });
        return;
      }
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
      const siteQuery = site.siteId === 'all' ? '' : `&siteId=${encodeURIComponent(site.siteId)}`;
      router.push(`/operations-ledger?eventId=${encodeURIComponent(result.eventId)}${siteQuery}`);
    } catch {
      if (!controller.signal.aborted && current.current === requestKey) setState({ key: requestKey, error: true });
    }
  }
  if (!allowed) return null;
  return <div><button type="button" disabled={!foreground || Boolean(visible?.pending)} onClick={() => void open()}>
    {locale.startsWith('ar') ? 'فتح سياق استجابة الموظفين' : 'Open staff response'}</button>
    <button type="button" disabled={!foreground || !statusAllowed || Boolean(visible?.pending)} onClick={() => void open(true)}>
      {locale.startsWith('ar') ? 'عرض حالة استجابة الموظفين' : 'Show staff response status'}</button>
    {visible?.task && <div>
      <p>{locale.startsWith('ar') ? 'الحالة اعتبارًا من' : 'Status as of'}: {new Date(visible.observedAt!).toLocaleTimeString(locale)}</p>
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
