'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';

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
  const [events, setEvents] = useState<SourceEvent[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!incidentId) return null;

  const load = () => {
    if (events || loading) return;
    setFailed(false);
    setLoading(true);
    fetch(`/web-api/alerts/incidents/${encodeURIComponent(incidentId)}`, {
      headers: { Accept: 'application/json' },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`incident_${response.status}`);
        return (await response.json()) as { sourceEvents?: SourceEvent[] };
      })
      .then((result) => {
        if (!Array.isArray(result.sourceEvents)) throw new Error('invalid_source_events');
        setEvents(result.sourceEvents);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  return (
    <details
      className="border-border/60 rounded-md border px-3 py-2 text-xs"
      onToggle={(event) => event.currentTarget.open && !failed && load()}
    >
      <summary className="text-foreground cursor-pointer font-medium">
        {t('detectionHistory', { count: detectionCount ?? 0 })}
      </summary>
      <div className="mt-3 space-y-3">
        {loading && <p className="text-muted-foreground">{t('historyLoading')}</p>}
        {failed && (
          <div role="alert" className="space-y-2">
            <p className="text-destructive">{t('historyUnavailable')}</p>
            <button type="button" onClick={load} className="text-primary underline">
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
