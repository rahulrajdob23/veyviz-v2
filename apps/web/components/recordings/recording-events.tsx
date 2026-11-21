'use client';

import { useEffect, useState } from 'react';
import { CatalogEventsPageSchema, uniqueCatalogOccurrences, type CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { Button } from '@/components/ui/button';
import { catalogSource, type CatalogSegment } from './catalog';
import { Link } from '@/i18n/navigation';
import { RecordingEventActions } from './recording-event-actions';

type Window = { cameraId: string; from: number; to: number; siteId?: string };
type ExactOccurrence = { eventId: string; incidentId: string; occurredAt: number };
type Props = ({ segment: CatalogSegment; window?: never } | { window: Window; segment?: never }) & {
  locale: string; seekWindow?: { from: number; to: number }; onSeekUtc?: (at: number) => void; initialOpen?: boolean;
  compact?: boolean; siteName?: string; activeEventId?: string; onVerifiedEvents?: (events: CatalogOccurrence[]) => void;
  exactOccurrence?: ExactOccurrence;
};
export function RecordingEvents(props: Props) {
  const scope = useAuthenticatedScope();
  const { segment, window } = props;
  const key = JSON.stringify([scope, segment?.id, segment?.cameraId, segment?.siteId, segment?.catalog?.sourceOwner, segment?.catalog?.events.authorized, segment?.catalog?.occurrence?.eventId, window?.cameraId, window?.siteId, window?.from, window?.to, props.exactOccurrence]);
  return <EventsSession key={key} {...props} scope={scope} />;
}

function EventsSession({ segment, window, locale, scope, seekWindow, onSeekUtc, initialOpen = false, compact = false, siteName, activeEventId, onVerifiedEvents, exactOccurrence }: Props & { scope: string | null }) {
  const ar = locale.startsWith('ar');
  const cameraId = window?.cameraId ?? segment!.cameraId;
  const siteId = window?.siteId ?? segment?.siteId;
  const source = segment ? catalogSource(segment) : null;
  const authorized = window !== undefined || segment?.catalog?.events.authorized === true;
  const validWindow = !window || (Number.isSafeInteger(window.from) && Number.isSafeInteger(window.to) && window.from >= 0 && window.from <= window.to && window.to - window.from <= 31 * 86_400_000);
  const base = window ? '/web-api/recording-catalog/events' : `/web-api/recording-catalog/${source!.owner}/${encodeURIComponent(source!.id)}/events`;
  const bounds = window ? new URLSearchParams({ cameraId, from: String(window.from), to: String(window.to) }).toString() : '';
  const windowFrom = window?.from; const windowTo = window?.to;
  const occurrence = segment?.catalog?.occurrence;
  const seed = !exactOccurrence && occurrence?.cameraId === cameraId ? occurrence : null;
  const exactId = exactOccurrence?.eventId;
  const exactIncident = exactOccurrence?.incidentId;
  const exactAt = exactOccurrence?.occurredAt;
  const [opened, setOpened] = useState(initialOpen);
  const [severity, setSeverity] = useState('all');
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);
  const [actionsOpen, setActionsOpen] = useState(true);
  const [cursor, setCursor] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [events, setEvents] = useState<CatalogOccurrence[]>(seed ? [seed] : []);
  const [state, setState] = useState<{ loading: boolean; error: boolean; denied: boolean; verified: boolean; next: string | null; total: number | null }>({ loading: false, error: false, denied: false, verified: false, next: null, total: null });
  useEffect(() => {
    if (state.verified) onVerifiedEvents?.(events);
    else if (state.denied) onVerifiedEvents?.([]);
  }, [events, state.verified, state.denied, onVerifiedEvents]);
  useEffect(() => {
    if (activeEventId) { setSelectedEvent(activeEventId); setActionsOpen(true); }
  }, [activeEventId]);
  useEffect(() => {
    if (!opened || !scope || !authorized || !validWindow) return;
    const controller = new AbortController();
    setState(value => ({ ...value, loading: true, error: false }));
    const query = new URLSearchParams(bounds); query.set('includeFidelity', '1'); query.set('limit', '100'); if (cursor) query.set('cursor', cursor);
    void authenticatedFetch(scope, `${base}?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (response.status === 401 || response.status === 403) {
          if (!controller.signal.aborted) { setEvents([]); setState({ loading: false, error: false, denied: true, verified: false, next: null, total: null }); }
          return;
        }
        if (!response.ok) throw new Error('Event request failed');
        const page = CatalogEventsPageSchema.parse(await response.json());
        if (!page.meta.authorized) {
          if (!controller.signal.aborted) { setEvents([]); setState({ loading: false, error: false, denied: true, verified: false, next: null, total: null }); }
          return;
        }
        if (page.data.some(event => event.cameraId !== cameraId || event.occurredAt > 8.64e15 || windowFrom !== undefined && windowTo !== undefined && (event.occurredAt < windowFrom || event.occurredAt > windowTo))) throw new Error('Event source mismatch');
        if (page.meta.hasNextPage && !page.meta.nextCursor) throw new Error('Event continuation unavailable');
        if (!controller.signal.aborted) {
          const matched = exactId === undefined ? page.data : page.data.filter(event =>
            event.eventId === exactId && event.incidentId === exactIncident && event.occurredAt === exactAt);
          setEvents(previous => uniqueCatalogOccurrences([...previous, ...matched]));
          setState({ loading: false, error: false, denied: false, verified: true, next: page.meta.hasNextPage ? page.meta.nextCursor : null, total: page.meta.total });
        }
      }).catch(() => { if (!controller.signal.aborted) setState(value => ({ ...value, loading: false, error: true })); });
    return () => controller.abort();
  }, [scope, opened, cursor, attempt, authorized, validWindow, base, bounds, cameraId, windowFrom, windowTo, exactId, exactIncident, exactAt]);
  if (!authorized) return null;
  if (!validWindow) return <p role="status" className="text-muted-foreground text-xs">{ar ? 'اختر فترة أحداث لا تتجاوز ٣١ يوماً.' : 'Choose an event window of at most 31 days.'}</p>;
  const visibleEvents = uniqueCatalogOccurrences(events).filter(event => severity === 'all' || String(event.severity) === severity);
  const selected = visibleEvents.find(event => event.eventId === selectedEvent) ?? visibleEvents[0];
  const severityStyle = selected?.severity.toLowerCase() === 'critical' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
    : selected?.severity.toLowerCase() === 'high' ? 'border-orange-500/30 bg-orange-500/10 text-orange-300'
      : selected?.severity.toLowerCase() === 'medium' ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
        : 'border-slate-600 bg-slate-800 text-slate-200';
  const heading = exactOccurrence ? (ar ? 'الحدث المرتبط بالتنبيه' : 'Linked alert occurrence') : (ar ? 'الأحداث المرتبطة' : 'Related events');
  return <section className={compact ? 'space-y-2' : 'space-y-3 rounded-xl border p-3 [&_button]:min-h-11'} aria-label={heading}>
    {exactOccurrence ? <h2 className="font-semibold">{heading}</h2> : !compact ? <Button variant="outline" onClick={() => setOpened(value => !value)} aria-expanded={opened}>{heading}</Button> : null}
    {opened ? <>
      {state.denied ? <p role="alert">{ar ? 'قراءة أحداث هذه الكاميرا غير مصرح بها.' : 'Event access for this camera is not authorized.'}</p> : <>
        {!compact && !exactOccurrence ? <>
        <p className="text-muted-foreground text-xs">{ar ? 'أحداث مصرح بها حسب وقت وقوعها؛ ليست عدداً للملفات الفريدة.' : 'Authorized occurrences by event time; this is not a count of unique files.'}{state.total === null ? '' : ` (${state.total})`}</p>
        <label className="flex items-center gap-2 text-sm">{ar ? 'الشدة' : 'Severity'}
          <select className="bg-background border-border min-h-11 rounded border px-2" value={severity} onChange={event => setSeverity(event.target.value)}>
            <option value="all">{ar ? 'كل الشدات' : 'All severities'}</option>
            {Array.from(new Set(events.map(event => String(event.severity)))).sort().map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <ul className="max-h-40 space-y-1 overflow-auto">{visibleEvents.map(event => <li key={JSON.stringify([event.cameraId, event.eventId])}>
          <button type="button" aria-pressed={selected?.eventId === event.eventId} onClick={() => { setSelectedEvent(event.eventId); setActionsOpen(true); }} className={`w-full rounded border px-2 py-1.5 text-start text-xs ${selected?.eventId === event.eventId ? 'border-blue-500 bg-blue-500/15' : 'border-border hover:bg-muted'}`}>
            <span className="font-semibold">{event.typeLabel || event.typeKey}</span>{' · '}
            <time dateTime={new Date(event.occurredAt).toISOString()}>{new Date(event.occurredAt).toLocaleString(locale, { timeZoneName: 'short' })}</time>
          </button>
        </li>)}</ul>
        </> : null}
        {selected ? <div aria-label={ar ? 'تفاصيل الحدث المحدد' : 'Selected event details'} className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-4 text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${severityStyle}`}>{!compact ? (ar ? 'شدة الحدث الأصلية: ' : 'Original event severity: ') : ''}{selected.severity}</span>{!compact ? <span className="break-all font-mono text-[11px] text-slate-400">{selected.eventId}</span> : null}</div>
          <h4 className="text-sm font-bold">{selected.typeLabel || selected.typeKey}</h4>
          <p className="break-words text-xs text-slate-300">{selected.description}</p>
          <dl className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
            <div className="flex justify-between gap-2"><dt className="text-slate-400">{ar ? 'الكاميرا' : 'Camera'}</dt><dd className="text-end font-medium">{segment?.cameraName || cameraId}</dd></div>
            {siteName ? <div className="flex justify-between gap-2"><dt className="text-slate-400">{ar ? 'الموقع' : 'Location'}</dt><dd className="text-end">{siteName}</dd></div> : null}
            <div className="flex justify-between gap-2"><dt className="text-slate-400">{ar ? 'وقت الحدث' : 'Event Time'}</dt><dd className="text-end font-mono text-blue-400"><time dateTime={new Date(selected.occurredAt).toISOString()}>{new Date(selected.occurredAt).toLocaleString(locale, { timeZoneName: 'short' })}</time></dd></div>
          </dl>
          <div className="flex flex-wrap gap-2">
            {onSeekUtc && seekWindow && selected.cameraId === cameraId && selected.occurredAt >= seekWindow.from && selected.occurredAt <= seekWindow.to ? <Button variant="outline" size="sm" onClick={() => onSeekUtc(selected.occurredAt)}>{ar ? 'الانتقال إلى وقت الحدث' : 'Jump to event time'}</Button> : null}
            {selected.incidentId && !actionsOpen ? <Button type="button" size="sm" variant="outline" onClick={() => setActionsOpen(true)}>{ar ? 'تفاصيل التنبيه' : 'Alert details'}</Button> : null}
            <Button asChild size="sm" variant="outline"><Link prefetch={false} href={`/alerts?${new URLSearchParams({ alertId: selected.eventId, cameraId: selected.cameraId, ...(selected.incidentId ? { incidentId: selected.incidentId } : {}), ...(siteId ? { siteId } : {}) })}`}>{ar ? 'فتح التنبيه وإجراءاته' : 'Open alert and actions'}</Link></Button>
          </div>
          {state.verified && !state.loading && !state.error && actionsOpen && selected.incidentId ? <RecordingEventActions key={JSON.stringify([scope, selected.cameraId, selected.eventId, selected.incidentId, siteId])} eventId={selected.eventId} incidentId={selected.incidentId} cameraId={selected.cameraId} siteId={siteId} locale={locale} resolutionUnavailable={Boolean(exactOccurrence)} onClose={() => setActionsOpen(false)} /> : null}
        </div> : null}
        {state.loading ? <p role="status">{ar ? 'جارٍ تحميل الأحداث…' : 'Loading events…'}</p> : null}
        {state.error ? <div role="alert">{ar ? 'تعذر تحميل الأحداث.' : 'Events could not be loaded.'}<Button variant="outline" onClick={() => { setCursor(undefined); setEvents(seed ? [seed] : []); setAttempt(value => value + 1); }}>{ar ? 'إعادة المحاولة' : 'Retry'}</Button></div> : null}
        {!state.loading && !state.error && !events.length && (!exactOccurrence || state.verified && !state.next) ? <p role="status">{exactOccurrence ? (ar ? 'تعذر تأكيد الحدث المرتبط.' : 'The linked occurrence could not be confirmed.') : (ar ? 'لا توجد أحداث مرتبطة.' : 'No related events.')}</p> : null}
        {state.next && (!exactOccurrence || !selected) ? <Button disabled={state.loading} variant="outline" onClick={() => setCursor(state.next!)}>{exactOccurrence ? (ar ? 'متابعة البحث عن الحدث' : 'Continue looking for the occurrence') : (ar ? 'المزيد من الأحداث' : 'More events')}</Button> : null}
      </>}
    </> : null}
  </section>;
}
