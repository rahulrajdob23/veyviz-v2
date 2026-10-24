'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { useAlertsStream } from '@/store/alertsStream';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

type SourceEvent = {
  id?: string;
  ts: number;
  summary: string;
  snapshotUrl?: string;
  payload?: Record<string, unknown>;
};

export function IncidentEventHistory({
  incidentId,
  detectionCount,
}: {
  incidentId?: string;
  detectionCount?: number;
}) {
  const t = useTranslations('dashboard.alertSheet');
  const scope = useAuthenticatedScope();
  const currentScopeRef = useRef(scope);
  currentScopeRef.current = scope;
  const [result, setResult] = useState<{ scope: string; incidentId: string; events: SourceEvent[] } | null>(null);
  const events = scope && result?.scope === scope && result.incidentId === incidentId ? result.events : null;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const connectionRevision = useAlertsStream((state) =>
    scope && state.scope === scope ? state.connectionRevision : 0,
  );

  useEffect(() => {
    setResult(null);
  }, [scope, incidentId]);

  useEffect(() => {
    if (!scope || !incidentId || !open) return;
    const controller = new AbortController();
    setFailed(false);
    setLoading(true);
    authenticatedFetch(scope, `/web-api/alerts/incidents/${encodeURIComponent(incidentId)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`incident_${response.status}`);
        return (await response.json()) as { sourceEvents?: SourceEvent[] };
      })
      .then((result) => {
        if (controller.signal.aborted || currentScopeRef.current !== scope) return;
        if (!Array.isArray(result.sourceEvents)) throw new Error('invalid_source_events');
        setResult({ scope, incidentId, events: result.sourceEvents });
      })
      .catch(() => {
        if (!controller.signal.aborted && currentScopeRef.current === scope) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted && currentScopeRef.current === scope) setLoading(false);
      });
    return () => controller.abort();
  }, [scope, incidentId, detectionCount, connectionRevision, open, retry]);

  if (!scope || !incidentId) return null;

  return (
    <details
      className="border-border/60 rounded-md border px-3 py-2 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="text-foreground cursor-pointer font-medium">
        {t('detectionHistory', { count: detectionCount ?? 0 })}
      </summary>
      <div className="mt-3 space-y-3">
        {loading && <p className="text-muted-foreground">{t('historyLoading')}</p>}
        {failed && (
          <div role="alert" className="space-y-2">
            <p className="text-destructive">{t('historyUnavailable')}</p>
            <button
              type="button"
              onClick={() => setRetry((value) => value + 1)}
              className="text-primary underline"
            >
              {t('historyRetry')}
            </button>
          </div>
        )}
        {events?.length === 0 && <p className="text-muted-foreground">{t('historyEmpty')}</p>}
        {events?.map((sourceEvent, index) => (
          <article
            className="border-border/50 space-y-2 border-t pt-3 first:border-0 first:pt-0"
            key={sourceEvent.id ?? `${sourceEvent.ts}-${index}`}
          >
            <time className="text-muted-foreground block">
              {new Date(sourceEvent.ts).toLocaleString()}
            </time>
            <p className="text-foreground">{sourceEvent.summary}</p>
            {sourceEvent.snapshotUrl && (
              <AlertSnapshotImage
                src={sourceEvent.snapshotUrl}
                alt={t('sourceEventImageAlt')}
                width={640}
                height={360}
                className="border-border/60 h-auto w-full rounded-md border object-cover"
                fallbackClassName="border-border/60 h-28 w-full rounded-md border"
              />
            )}
            {sourceEvent.payload && (
              <details className="text-muted-foreground">
                <summary className="cursor-pointer">{t('sourceEventDetails')}</summary>
                <pre className="bg-muted/50 mt-2 max-h-48 overflow-auto rounded p-2 text-[10px] leading-relaxed">
                  {JSON.stringify(sourceEvent.payload, null, 2)}
                </pre>
              </details>
            )}
          </article>
        ))}
      </div>
    </details>
  );
}
