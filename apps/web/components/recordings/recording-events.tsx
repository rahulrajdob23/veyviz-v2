'use client';

import { useEffect, useState } from 'react';
import { CatalogEventsPageSchema, uniqueCatalogOccurrences, type CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { Button } from '@/components/ui/button';
import { catalogSource, type CatalogSegment } from './catalog';
import { Link } from '@/i18n/navigation';

type Window = { cameraId: string; from: number; to: number; siteId?: string };
type Props = ({ segment: CatalogSegment; window?: never } | { window: Window; segment?: never }) & {
  locale: string; seekWindow?: { from: number; to: number }; onSeekUtc?: (at: number) => void;
};
export function RecordingEvents(props: Props) {
  const scope = useAuthenticatedScope();
  const { segment, window } = props;
  const key = JSON.stringify([scope, segment?.id, segment?.catalog?.sourceOwner, segment?.catalog?.events.authorized, window?.cameraId, window?.from, window?.to]);
  return <EventsSession key={key} {...props} scope={scope} />;
}

function EventsSession({ segment, window, locale, scope, seekWindow, onSeekUtc }: Props & { scope: string | null }) {
  const ar = locale.startsWith('ar');
  const cameraId = window?.cameraId ?? segment!.cameraId;
  const siteId = window?.siteId ?? segment?.siteId;
  const source = segment ? catalogSource(segment) : null;
  const authorized = window !== undefined || segment?.catalog?.events.authorized === true;
  const validWindow = !window || (Number.isSafeInteger(window.from) && Number.isSafeInteger(window.to) && window.from >= 0 && window.from <= window.to && window.to - window.from <= 31 * 86_400_000);
  const base = window ? '/web-api/recording-catalog/events' : `/web-api/recording-catalog/${source!.owner}/${encodeURIComponent(source!.id)}/events`;
  const bounds = window ? new URLSearchParams({ cameraId, from: String(window.from), to: String(window.to) }).toString() : '';
  const windowFrom = window?.from; const windowTo = window?.to;
  const seed = segment?.catalog?.occurrence;
  const [opened, setOpened] = useState(false);
  const [cursor, setCursor] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [events, setEvents] = useState<CatalogOccurrence[]>(seed ? [seed] : []);
  const [state, setState] = useState<{ loading: boolean; error: boolean; denied: boolean; next: string | null; total: number | null }>({ loading: false, error: false, denied: false, next: null, total: null });
  useEffect(() => {
    if (!opened || !scope || !authorized || !validWindow) return;
    const controller = new AbortController();
    setState(value => ({ ...value, loading: true, error: false }));
    const query = new URLSearchParams(bounds); query.set('limit', '100'); if (cursor) query.set('cursor', cursor);
    void authenticatedFetch(scope, `${base}?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (response.status === 401 || response.status === 403) {
          if (!controller.signal.aborted) { setEvents([]); setState({ loading: false, error: false, denied: true, next: null, total: null }); }
          return;
        }
        if (!response.ok) throw new Error('Event request failed');
        const page = CatalogEventsPageSchema.parse(await response.json());
        if (!page.meta.authorized) {
          if (!controller.signal.aborted) { setEvents([]); setState({ loading: false, error: false, denied: true, next: null, total: null }); }
          return;
        }
        if (page.data.some(event => event.cameraId !== cameraId || event.occurredAt > 8.64e15 || windowFrom !== undefined && windowTo !== undefined && (event.occurredAt < windowFrom || event.occurredAt > windowTo))) throw new Error('Event source mismatch');
        if (page.meta.hasNextPage && !page.meta.nextCursor) throw new Error('Event continuation unavailable');
        if (!controller.signal.aborted) {
          setEvents(previous => uniqueCatalogOccurrences([...previous, ...page.data]));
          setState({ loading: false, error: false, denied: false, next: page.meta.hasNextPage ? page.meta.nextCursor : null, total: page.meta.total });
        }
      }).catch(() => { if (!controller.signal.aborted) setState(value => ({ ...value, loading: false, error: true })); });
    return () => controller.abort();
  }, [scope, opened, cursor, attempt, authorized, validWindow, base, bounds, cameraId, windowFrom, windowTo]);
  if (!authorized) return null;
  if (!validWindow) return <p role="status" className="text-muted-foreground text-xs">{ar ? 'اختر فترة أحداث لا تتجاوز ٣١ يوماً.' : 'Choose an event window of at most 31 days.'}</p>;
  return <section className="space-y-3 rounded-xl border p-3 [&_button]:min-h-11" aria-label={ar ? 'الأحداث المرتبطة' : 'Related events'}>
    <Button variant="outline" onClick={() => setOpened(value => !value)} aria-expanded={opened}>{ar ? 'الأحداث المرتبطة' : 'Related events'}</Button>
    {opened ? <>
      {state.denied ? <p role="alert">{ar ? 'قراءة أحداث هذه الكاميرا غير مصرح بها.' : 'Event access for this camera is not authorized.'}</p> : <>
        <p className="text-muted-foreground text-xs">{ar ? 'أحداث مصرح بها حسب وقت وقوعها؛ ليست عدداً للملفات الفريدة.' : 'Authorized occurrences by event time; this is not a count of unique files.'}{state.total === null ? '' : ` (${state.total})`}</p>
        <ul className="max-h-64 space-y-3 overflow-auto">{uniqueCatalogOccurrences(events).map(event => <li key={JSON.stringify([event.cameraId, event.eventId])} className="space-y-1 text-sm">
          <p className="font-medium">{event.typeLabel || event.typeKey} · {ar ? 'شدة الحدث الأصلية' : 'Original event severity'}: {event.severity}</p>
          <time dateTime={new Date(event.occurredAt).toISOString()}>{new Date(event.occurredAt).toLocaleString(locale, { timeZoneName: 'short' })}</time>
          <p className="break-words">{event.description}</p>
          <div className="flex flex-wrap gap-2">
            {onSeekUtc && seekWindow && event.cameraId === cameraId && event.occurredAt >= seekWindow.from && event.occurredAt <= seekWindow.to ? <Button variant="outline" size="sm" onClick={() => onSeekUtc(event.occurredAt)}>{ar ? 'الانتقال إلى وقت الحدث' : 'Jump to event time'}</Button> : null}
            <Button asChild size="sm" variant="outline"><Link prefetch={false} href={`/alerts?${new URLSearchParams({ alertId: event.eventId, cameraId: event.cameraId, ...(event.incidentId ? { incidentId: event.incidentId } : {}), ...(siteId ? { siteId } : {}) })}`}>{ar ? 'فتح التنبيه وإجراءاته' : 'Open alert and actions'}</Link></Button>
          </div>
        </li>)}</ul>
        {state.loading ? <p role="status">{ar ? 'جارٍ تحميل الأحداث…' : 'Loading events…'}</p> : null}
        {state.error ? <div role="alert">{ar ? 'تعذر تحميل الأحداث.' : 'Events could not be loaded.'}<Button variant="outline" onClick={() => { setCursor(undefined); setEvents(seed ? [seed] : []); setAttempt(value => value + 1); }}>{ar ? 'إعادة المحاولة' : 'Retry'}</Button></div> : null}
        {!state.loading && !state.error && !events.length ? <p role="status">{ar ? 'لا توجد أحداث مرتبطة.' : 'No related events.'}</p> : null}
        {state.next ? <Button disabled={state.loading} variant="outline" onClick={() => setCursor(state.next!)}>{ar ? 'المزيد من الأحداث' : 'More events'}</Button> : null}
      </>}
    </> : null}
  </section>;
}
