'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { EFFECTIVE_ACCESS_IAM_MUTATION_EVENT } from '@/components/providers/effective-access-cache';
import { hasAccess, OPERATIONS_LEDGER_NAV_ACCESS } from '@/lib/access-control';
import { OperationsAlertTriageReadError, parseOperationsAuditIncidentId, readOperationsAlertTriage,
  type OperationsAlertTriageAudit } from '@/lib/operations-ledger';

export function AlertsTriageAudit({ incidentId: input }: { incidentId: unknown }) {
  const w = useTranslations('alertsWorkspace');
  const locale = useLocale();
  const incidentId = parseOperationsAuditIncidentId(input);
  const scope = useAuthenticatedScope();
  const { data: session, status } = useSession();
  const tenantId = session?.tenant?.trim();
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const permitted = Boolean(scope && tenantId && status === 'authenticated' && !loading && !error && hasAccess(access, OPERATIONS_LEDGER_NAV_ACCESS));
  const fresh = permitted && site.ready;
  // Camera grants belong to operations.ledger.read at the Gateway, not camera.registry.read.
  const authority = JSON.stringify([scope, tenantId, access, fresh, site.siteId]);
  const lifetime = useRef({ authority, generation: 0 });
  if (lifetime.current.authority !== authority) lifetime.current = { authority, generation: lifetime.current.generation + 1 };
  const owner = `${authority}:${lifetime.current.generation}`;
  const ownerRef = useRef(owner); ownerRef.current = owner;
  const key = JSON.stringify([owner, incidentId]);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; result?: OperationsAlertTriageAudit; error?: 'denied' | 'unavailable' } | null>(null);
  const [pending, setPending] = useState(false);
  const readGeneration = useRef(0);
  const refresh = useCallback(() => {
    readGeneration.current += 1; setState(null); setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    const refreshVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refreshVisible);
    window.addEventListener(EFFECTIVE_ACCESS_IAM_MUTATION_EVENT, refresh);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener(EFFECTIVE_ACCESS_IAM_MUTATION_EVENT, refresh);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [refresh]);
  const current = fresh && incidentId && state?.key === key ? state : null;
  useEffect(() => {
    if (!fresh || !scope || !incidentId) { setPending(false); return; }
    const controller = new AbortController(); const requestOwner = owner;
    const generation = ++readGeneration.current;
    const active = () => !controller.signal.aborted && ownerRef.current === requestOwner && readGeneration.current === generation;
    setState(null); setPending(true);
    void readOperationsAlertTriage(scope, incidentId, controller.signal).then((result) => {
      if (!active()) return;
      if (result.items.some((item) => item.tenantId !== tenantId) || result.latest && result.latest.tenantId !== tenantId) {
        setState({ key, error: 'denied' }); return;
      }
      setState({ key, result });
    }).catch((failure: unknown) => {
      if (active()) setState({ key,
        error: failure instanceof OperationsAlertTriageReadError && [401, 403, 410].includes(failure.status) ? 'denied' : 'unavailable' });
    }).finally(() => { if (active()) setPending(false); });
    return () => controller.abort();
  }, [fresh, scope, tenantId, incidentId, owner, key, revision]);
  const result = current?.result;
  const time = (value: number) => new Date(value).toLocaleString(locale);
  const rows = result ? [...result.items].sort((a, b) => b.triageVersion - a.triageVersion) : [];
  return <section className="mx-auto grid w-full max-w-5xl gap-5 p-4 md:p-6" aria-labelledby="alerts-triage-audit-title" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 id="alerts-triage-audit-title" className="text-xl font-semibold">{w('auditTitle')}</h1>
        {incidentId && <p className="text-sm text-muted-foreground">{w('linkedIncident', { id: incidentId })}</p>}</div>
      <div className="flex items-center gap-3"><Link href="/alerts" className="text-sm text-primary underline">{w('returnQueue')}</Link>
        <Button variant="outline" disabled={!fresh || !incidentId || pending} onClick={refresh}>{w('refreshQueue')}</Button></div>
    </header>
    {!incidentId ? <p role="alert">{w('auditInvalid')}</p>
      : !permitted && !loading ? <p role="alert">{w('auditDenied')}</p>
        : current?.error ? <p role="alert">{w(current.error === 'denied' ? 'auditDenied' : 'auditUnavailable')}</p>
          : !fresh && !loading ? <p role="alert">{w('auditUnavailable')}</p>
            : pending || !result ? <p role="status">{w('loadingHistory')}</p> : <>
              <div className="grid gap-2 rounded-lg border border-border bg-card p-4">
                <p>{w('auditProjected', { count: result.total })}</p>
                <p>{w('auditLatest')}: {result.latest ? w(result.latest.triageStatus) : w('unavailable')}</p>
                <p className="text-sm text-muted-foreground">{w('projectionPending')}</p>
                <p className="text-xs text-muted-foreground">{w('auditTime')}: <time dateTime={new Date(result.generatedAt).toISOString()}>{time(result.generatedAt)}</time></p>
                {result.total > rows.length && <p role="status">{w('auditPartial', { count: rows.length })}</p>}
              </div>
              {!rows.length ? <p role="status">{w('auditEmpty')}</p> : <ol className="grid gap-3" aria-label={w('auditHistory')}>
                {rows.map((event) => <li key={event.transitionId} className="grid gap-2 rounded-lg border border-border bg-card p-4">
                  <h2 className="font-semibold">{w(event.previousTriageStatus === 'new' ? 'active' : event.previousTriageStatus)} → {w(event.triageStatus)}</h2>
                  <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">{w('auditVersion')}</dt><dd>{event.triageVersion}</dd></div>
                    <div><dt className="text-muted-foreground">{w('operator')}</dt><dd>{event.actorId}</dd></div>
                    <div><dt className="text-muted-foreground">{w('auditTime')}</dt><dd><time dateTime={new Date(event.occurredAt).toISOString()}>{time(event.occurredAt)}</time></dd></div>
                    <div><dt className="text-muted-foreground">{w('cameras')}</dt><dd>{event.cameraId}</dd></div>
                    <div><dt className="text-muted-foreground">{w('auditTransition')}</dt><dd className="break-all">{event.transitionId}</dd></div>
                  </dl>
                  {event.note && <p className="whitespace-pre-wrap text-sm">{w('auditNote')}: {event.note}</p>}
                </li>)}
              </ol>}
            </>}
  </section>;
}
