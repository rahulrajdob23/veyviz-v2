'use client';

import { useEffect, useState } from 'react';
import { CatalogEventsPageSchema, uniqueCatalogOccurrences, type CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { Button } from '@/components/ui/button';
import { catalogSource, type CatalogSegment } from './catalog';
import { Link } from '@/i18n/navigation';

type Props = { segment: CatalogSegment; locale: string; seekWindow?: { from: number; to: number }; onSeekUtc?: (at: number) => void };
export function RecordingEvents({ segment, locale, seekWindow, onSeekUtc }: Props) {
  const scope = useAuthenticatedScope();
  return <EventsSession key={JSON.stringify([scope, segment.id, segment.catalog?.sourceOwner, segment.catalog?.events.authorized])} segment={segment} locale={locale} scope={scope} seekWindow={seekWindow} onSeekUtc={onSeekUtc} />;
}

function EventsSession({ segment, locale, scope, seekWindow, onSeekUtc }: Props & { scope: string | null }) {
  const ar = locale.startsWith('ar');
  const [opened, setOpened] = useState(false);
  const [cursor, setCursor] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [events, setEvents] = useState<CatalogOccurrence[]>(segment.catalog?.occurrence ? [segment.catalog.occurrence] : []);
  const [state, setState] = useState<{ loading: boolean; error: boolean; next: string | null; total: number | null }>({ loading: false, error: false, next: null, total: null });
  useEffect(() => {
    if (!opened || !scope || !segment.catalog?.events.authorized) return;
    const controller = new AbortController();
    const source = catalogSource(segment);
    setState(value => ({ ...value, loading: true, error: false }));
    const query = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) });
    void authenticatedFetch(scope, `/web-api/recording-catalog/${source.owner}/${encodeURIComponent(source.id)}/events?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Event request failed');
        const page = CatalogEventsPageSchema.parse(await response.json());
        if (page.data.some(event => event.cameraId !== segment.cameraId || event.occurredAt > 8.64e15)) throw new Error('Event source mismatch');
        if (!page.meta.authorized || (page.meta.hasNextPage && !page.meta.nextCursor)) throw new Error('Event access unavailable');
        if (!controller.signal.aborted) {
          setEvents(previous => uniqueCatalogOccurrences([...previous, ...page.data]));
          setState({ loading: false, error: false, next: page.meta.hasNextPage ? page.meta.nextCursor : null, total: page.meta.total });
        }
      }).catch(() => { if (!controller.signal.aborted) setState(value => ({ ...value, loading: false, error: true })); });
    return () => controller.abort();
  }, [scope, opened, cursor, attempt, segment]);
  if (!segment.catalog?.events.authorized) return null;
  return <section className="space-y-3 rounded-xl border p-3" aria-label={ar ? 'الأحداث المرتبطة' : 'Related events'}>
    <Button variant="outline" onClick={() => setOpened(value => !value)} aria-expanded={opened}>{ar ? 'الأحداث المرتبطة' : 'Related events'}</Button>
    {opened ? <>
      <p className="text-muted-foreground text-xs">{ar ? 'أحداث مصرح بها حسب وقت وقوعها؛ ليست عدداً للملفات الفريدة.' : 'Authorized occurrences by event time; this is not a count of unique files.'}{state.total === null ? '' : ` (${state.total})`}</p>
      <ul className="max-h-64 space-y-3 overflow-auto">{uniqueCatalogOccurrences(events).map(event => <li key={JSON.stringify([event.cameraId, event.eventId])} className="space-y-1 text-sm">
        <p className="font-medium">{event.typeLabel || event.typeKey} · {event.severity}</p>
        <time dateTime={new Date(event.occurredAt).toISOString()}>{new Date(event.occurredAt).toLocaleString(locale)}</time>
        <p className="break-words">{event.description}</p>
        <div className="flex flex-wrap gap-2">
          {onSeekUtc && seekWindow && event.cameraId === segment.cameraId && event.occurredAt >= seekWindow.from && event.occurredAt <= seekWindow.to ? <Button variant="outline" size="sm" onClick={() => onSeekUtc(event.occurredAt)}>{ar ? 'الانتقال إلى وقت الحدث' : 'Jump to event time'}</Button> : null}
          <Button asChild size="sm" variant="outline"><Link href={`/alerts?${new URLSearchParams({ alertId: event.eventId, cameraId: event.cameraId, ...(event.incidentId ? { incidentId: event.incidentId } : {}), ...(segment.siteId ? { siteId: segment.siteId } : {}) })}`}>{ar ? 'فتح التنبيه وإجراءاته' : 'Open alert and actions'}</Link></Button>
        </div>
      </li>)}</ul>
      {state.loading ? <p role="status">{ar ? 'جارٍ تحميل الأحداث…' : 'Loading events…'}</p> : null}
      {state.error ? <div role="alert">{ar ? 'تعذر تحميل الأحداث.' : 'Events could not be loaded.'}<Button variant="outline" onClick={() => setAttempt(value => value + 1)}>{ar ? 'إعادة المحاولة' : 'Retry'}</Button></div> : null}
      {!state.loading && !state.error && !events.length ? <p role="status">{ar ? 'لا توجد أحداث مرتبطة.' : 'No related events.'}</p> : null}
      {state.next ? <Button disabled={state.loading} variant="outline" onClick={() => setCursor(state.next!)}>{ar ? 'المزيد من الأحداث' : 'More events'}</Button> : null}
    </> : null}
  </section>;
}
