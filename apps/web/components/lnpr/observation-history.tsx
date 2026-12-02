'use client';

import * as React from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { buildLnprQueryString, normalizeLnprObservationsResponse } from '@/lib/lnpr';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

type Props = {
  siteId?: string;
  cameraId?: string;
  from?: number | Date | null;
  to?: number | Date | null;
};

export function ObservationHistory({ siteId, cameraId, from, to }: Props) {
  const t = useTranslations('lnpr') as (key: string, values?: Record<string, string | number>) => string;
  const locale = useLocale();
  const [page, setPage] = React.useState(1);
  const [revision, setRevision] = React.useState(0);
  const query = new URLSearchParams(buildLnprQueryString({ cameraId, from, to, page, limit: 20 }));
  if (siteId) query.set('siteId', siteId);
  const queryString = query.toString();
  const [result, setResult] = React.useState<ReturnType<typeof normalizeLnprObservationsResponse> | null>(null);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError(false);
    void fetch(`/web-api/lpr/lnpr-events?${queryString}`, { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Observation request failed');
        return response.json();
      })
      .then((payload: unknown) => {
        if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { data?: unknown }).data)) throw new Error('Invalid observation response');
        if (!controller.signal.aborted) setResult(normalizeLnprObservationsResponse(payload));
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [queryString, revision]);

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <p className="text-muted-foreground text-sm">{t('observations.description')}</p>
        {error ? (
          <div role="alert" className="flex items-center gap-3 text-sm">
            {t('observations.error')}
            <Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>{t('ledger.retry')}</Button>
          </div>
        ) : !result ? <p role="status">{t('observations.loading')}</p> : result.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('observations.empty')}</p>
        ) : (
          <ul className="divide-y">
            {result.data.map((event) => (
              <li key={event.id} className="flex items-center gap-3 py-3 text-sm">
                <ObservationSnapshot id={event.id} available={event.snapshotAvailable} plate={event.plateText} />
                <div className="min-w-0">
                  <div className="font-mono font-semibold">{event.plateText}</div>
                  <div>{event.cameraName || event.cameraId} · {new Date(event.ts).toLocaleString(locale)}</div>
                  <div className="text-muted-foreground">{t(`status.direction.${event.direction}`)} · {t('observations.confidence', { value: Math.round(event.confidence * 100) })}</div>
                  {event.visitReviewReason && <div className="text-muted-foreground">{t(`observations.visitReview.${event.visitReviewReason}`)}</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {result && result.meta.total > 20 && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>{t('observations.previous')}</Button>
            <span className="text-sm">{t('observations.page', { page })}</span>
            <Button variant="outline" size="sm" disabled={page * 20 >= result.meta.total} onClick={() => setPage((value) => value + 1)}>{t('observations.next')}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ObservationSnapshot({ id, available, plate }: { id: string; available: boolean; plate: string }) {
  const t = useTranslations('lnpr') as (key: string, values?: Record<string, string | number>) => string;
  const [failed, setFailed] = React.useState(false);
  if (!available || failed) return <div className="text-muted-foreground w-20 shrink-0 text-xs">{t('evidence.unavailable')}</div>;
  return <img className="h-12 w-20 shrink-0 rounded object-cover" src={`/web-api/media/lpr/recognitions/${encodeURIComponent(id)}/snapshot`} alt={t('observations.snapshotAlt', { plate })} onError={() => setFailed(true)} />;
}
