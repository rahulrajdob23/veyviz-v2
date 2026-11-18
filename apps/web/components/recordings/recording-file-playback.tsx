'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, Layers } from 'lucide-react';
import type { CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import type { RecordingSegment } from '@veyviz/shared';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { normalizeId } from '@/lib/normalize-id';
import { readCatalogSelection, catalogSource, type CatalogSegment } from './catalog';
import { readCatalogPage } from './use-recording-workspace-data';
import { RecordingPreview } from './recording-preview';
import { loadedRecordingCoverage, RecordingTimeline, TimelineStill } from './recording-timeline';

export function recordingFileKey(segment: RecordingSegment) {
  const source = catalogSource(segment);
  return JSON.stringify([source.owner, source.id, segment.cameraId, segment.start, segment.end, segment.hasMedia]);
}

export function recordingFileAtUtc(files: RecordingSegment[], cameraId: string, at: number, exclude?: string) {
  if (!Number.isSafeInteger(at) || at < 0 || at > 8.64e15) return null;
  return loadedRecordingCoverage(files, cameraId).files.find(file => file.segment.id !== exclude &&
    (file.segment.hasMedia ?? Boolean(file.segment.vaultKey)) && (file.segment as CatalogSegment).catalog?.availability !== 'unavailable' && at >= file.from && at < file.to)?.segment ?? null;
}

export type RecordingFileFilters = { siteId?: string; floorId?: string; zoneId?: string; kind?: 'all' | 'unknown' | 'continuous' | 'event_clip'; from?: number; to?: number };

function agreesWithLocation(candidate: string | undefined, selected: string | undefined, filter: string | undefined) {
  const id = normalizeId(candidate);
  return !id || [normalizeId(selected), normalizeId(filter)].every(expected => !expected || expected === id);
}

function matchesCameraLocation(file: CatalogSegment, selected: CatalogSegment, filters: RecordingFileFilters) {
  return file.cameraId === selected.cameraId && agreesWithLocation(file.siteId, selected.siteId, filters.siteId) &&
    agreesWithLocation(file.floorId, selected.floorId, filters.floorId) && agreesWithLocation(file.zoneId, selected.zoneId, filters.zoneId);
}

/** Continuation exists only in this mounted, explicitly started saved-file session. */
export function RecordingFilePlayback({ segment, loadedSegments, locale, canPlayback, canReadEvents, filters, onSelect, onTransition, autoPlay = false, onAutoPlayConsumed, onBack, filterAction, resultCount, siteName, playerTitle, onOpenLive, actions, suspended = false }: {
  segment: RecordingSegment; loadedSegments: RecordingSegment[]; locale: string; canPlayback: boolean; canReadEvents: boolean;
  filters: RecordingFileFilters; onSelect: (segment: RecordingSegment, intent?: 'play') => void; onTransition: (segment: RecordingSegment) => boolean;
  autoPlay?: boolean; onAutoPlayConsumed?: () => void;
  onBack?: () => void; actions?: ReactNode; filterAction?: ReactNode;
  resultCount?: number; siteName?: string; playerTitle?: string; onOpenLive?: () => void;
  suspended?: boolean;
}) {
  const scope = useAuthenticatedScope();
  const sourceKey = recordingFileKey(segment);
  const [startedSource, setStartedSource] = useState<string | null>(null);
  const [request, setRequest] = useState<{ key: string; at: number; id: number }>();
  const [position, setPosition] = useState<number>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopEpoch, setStopEpoch] = useState(0);
  const [siblingKind, setSiblingKind] = useState<'all' | 'continuous' | 'event_clip'>();
  const [timelineZoom, setTimelineZoom] = useState<{ scope: string; value: number }>();
  const [inspectedEvent, setInspectedEvent] = useState<{ key: string; id: string }>();
  const [verifiedEvents, setVerifiedEvents] = useState<{ key: string; events: CatalogOccurrence[] }>();
  const { catalog: clip, continuousContext } = segment as CatalogSegment;
  const cameraSegments = useMemo(() => loadedSegments.filter(file => matchesCameraLocation(file, segment, filters)), [loadedSegments, segment, filters]);
  const pending = useRef<AbortController>();
  const workspace = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const contextKey = JSON.stringify([scope, sourceKey, canPlayback, suspended, continuousContext?.sourceId, continuousContext?.atUtc, filters.siteId, filters.floorId, filters.zoneId, filters.kind, filters.from, filters.to]);
  const current = useRef({ key: contextKey, generation: 0, onTransition });
  if (current.current.key !== contextKey) current.current = { key: contextKey, generation: current.current.generation + 1, onTransition };
  current.current.onTransition = onTransition;
  const active = !suspended && canPlayback && startedSource === sourceKey;
  const arabic = locale.startsWith('ar');
  useEffect(() => () => pending.current?.abort(), [contextKey]);
  const authorityKey = JSON.stringify([scope, canPlayback, filters.siteId, filters.floorId, filters.zoneId, filters.kind, filters.from, filters.to]);
  const eventsKey = JSON.stringify([authorityKey, sourceKey, canReadEvents, clip?.events.authorized]);
  const receiveEvents = useCallback((events: CatalogOccurrence[]) => setVerifiedEvents({ key: eventsKey, events }), [eventsKey]);
  useEffect(() => { pending.current?.abort(); setStartedSource(null); setRequest(undefined); setPosition(undefined); setBusy(false); }, [authorityKey]);
  useEffect(() => { if (suspended) { pending.current?.abort(); setStartedSource(null); setRequest(undefined); setPosition(undefined); setBusy(false); } }, [suspended]);
  useEffect(() => {
    if (startedSource !== sourceKey) { setStartedSource(null); setRequest(undefined); setPosition(undefined); setBusy(false); }
    // Only the explicit continuation updates the destination and started source together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  async function seekUtc(at: number, ended = false, jump = false) {
    if (!scope || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15 || (jump
      ? suspended || !canPlayback || !continuousContext || continuousContext.atUtc !== at
      : !active || (filters.from !== undefined && at < filters.from) || (filters.to !== undefined && at > filters.to))) return;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    const generation = current.current.generation;
    const unchanged = () => !controller.signal.aborted && current.current.generation === generation;
    setBusy(true); setMessage('');
    let denied = false;
    try {
      const eligible = (file: RecordingSegment) => {
        const catalog = (file as CatalogSegment).catalog;
        return (!filters.siteId || (file as CatalogSegment).siteId === filters.siteId) &&
          (!filters.floorId || file.floorId === filters.floorId) && (!filters.zoneId || file.zoneId === filters.zoneId) &&
          (!filters.kind || filters.kind === 'all' || catalog?.kind === filters.kind);
      };
      let target: RecordingSegment | null = null;
      if (!jump) {
        target = (!ended && eligible(segment) ? recordingFileAtUtc([segment], segment.cameraId, at) : null) ?? recordingFileAtUtc([...cameraSegments.filter(file => file.id !== segment.id), segment].filter(eligible), segment.cameraId, at, ended ? segment.id : undefined);
        if (!target && !ended) {
          // One bounded metadata page, with current lineage/kind filters; never scan the library or infer absence.
          const query = new URLSearchParams({ cameraId: segment.cameraId, from: String(at), to: String(at), limit: '100', includeFidelity: '1' });
          for (const field of ['siteId', 'floorId', 'zoneId', 'kind'] as const) if (filters[field]) query.set(field, filters[field]!);
          const response = await authenticatedFetch(scope, `/web-api/recording-catalog?${query}`, { cache: 'no-store', signal: controller.signal });
          if (!response.ok) { denied = response.status === 401 || response.status === 403; throw new Error('catalog unavailable'); }
          const page = readCatalogPage(await response.json());
          target = recordingFileAtUtc(page.segments.filter(file => matchesCameraLocation(file, segment, filters) && eligible(file)), segment.cameraId, at);
        }
      }
      if (!unchanged()) return;
      if (!target && !jump) {
        setMessage(ended
          ? (arabic ? 'انتهى التشغيل. لم يتم العثور على تسجيل تالٍ في الملفات المحملة.' : 'Playback finished. No next recording was found among the loaded files.')
          : (arabic ? 'لا يوجد ملف قابل للتشغيل عند هذا الوقت في نتيجة البيانات المحدودة. هذا لا يثبت غياب التسجيل.' : 'No playable file at this time in the bounded metadata result. This does not prove footage is absent.'));
        if (ended) setStartedSource(null);
        return;
      }
      const source = jump ? { owner: 'recordings', id: continuousContext!.sourceId } : catalogSource(target!);
      const response = await authenticatedFetch(scope, `/web-api/recording-catalog/${source.owner}/${encodeURIComponent(source.id)}?includeFidelity=1${source.owner === 'alerts' ? '&includeContinuousContext=1' : ''}`, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) { denied = response.status === 401 || response.status === 403; throw new Error('current source unavailable'); }
      const refreshed = readCatalogSelection(await response.json());
      if (!unchanged()) return;
      const confirmed = recordingFileAtUtc([refreshed], segment.cameraId, at);
      if (!confirmed || !matchesCameraLocation(refreshed, segment, filters) || (jump
        ? refreshed.catalog?.kind !== 'continuous' || !refreshed.catalog.media.playback
          || refreshed.catalog.sourceOwner !== 'recordings' || refreshed.catalog.sourceId !== source.id
          || !clip?.siteId || refreshed.siteId !== clip.siteId
        : !eligible(confirmed) || recordingFileKey(confirmed) !== recordingFileKey(target!))) throw new Error('source changed');
      if (!current.current.onTransition(confirmed)) { denied = true; throw new Error('source authority changed'); }
      const key = recordingFileKey(confirmed);
      setBusy(false); setStartedSource(key); setRequest({ key, at, id: ++sequence.current }); setPosition(undefined);
    } catch {
      if (unchanged()) {
        if (denied) { setStartedSource(null); setRequest(undefined); setStopEpoch(value => value + 1); }
        setMessage(arabic ? 'تعذر التحقق من الملف أو صلاحية التشغيل الحالية. لم يتم الانتقال.' : 'The file or current playback access could not be verified. Playback did not move.');
      }
    } finally { if (unchanged()) setBusy(false); }
  }

  const selectFile = (file: RecordingSegment) => {
    pending.current?.abort(); setStartedSource(null); setRequest(undefined); setStopEpoch(value => value + 1);
    const item = (file as CatalogSegment).catalog;
    if (canPlayback && item?.kind === 'event_clip' && item.media.playback && item.availability !== 'unavailable') onSelect(file, 'play');
    else onSelect(file);
  };
  const timeline = clip?.kind === 'event_clip' && !clip.capture ? null : <RecordingTimeline segment={segment} loadedSegments={cameraSegments} locale={locale} canReadEvents={canReadEvents} onSelect={selectFile} compact
    zoomPreference={timelineZoom} onZoomChange={setTimelineZoom}
    verifiedEvents={verifiedEvents?.key === eventsKey ? verifiedEvents.events : undefined}
    onSelectEvent={id => setInspectedEvent({ key: eventsKey, id })}
    seekFrom={filters.from} seekTo={filters.to} positionUtc={position} canSeekUtc={active && !busy} onSeekUtc={at => { void seekUtc(at); }} />;

  const playbackNotice = <>
    {busy ? <p role="status" className="px-4 py-2 text-xs">{arabic ? 'جارٍ التحقق من الملف وصلاحية التشغيل…' : 'Checking the file and current playback access…'}</p> : null}
    {message ? <p role="status" className="px-4 py-2 text-xs">{message}</p> : null}
    {continuousContext && canPlayback && !suspended ? <div className="flex flex-wrap items-center justify-between gap-2 border-y border-indigo-400/20 bg-indigo-950/80 px-4 py-2 text-xs">
      <span className="text-indigo-200">{arabic ? 'سياق الحدث' : 'Need to scrub earlier or later?'}</span>
      <button type="button" disabled={busy} className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-500 disabled:opacity-60" onClick={() => { void seekUtc(continuousContext.atUtc, false, true); }}>
        {arabic ? 'فتح وقت الحدث في التسجيل المستمر' : 'Open Moment in Full Continuous Stream'}<ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
      </button>
    </div> : null}
  </>;

  const rail = <RecordingClipRail segment={segment} loadedSegments={cameraSegments} siteName={siteName} locale={locale} siblingKind={siblingKind} onKindChange={setSiblingKind} onSelect={selectFile} />;
  return <div id="recordings-file-workspace" ref={workspace} className="min-w-0 fullscreen:overflow-y-auto fullscreen:bg-[#0b1220]">
    {onBack || filterAction ? <div className="flex items-center gap-2 border-b border-slate-800 px-3 py-1.5">
      {onBack ? <button type="button" onClick={onBack} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"><ArrowLeft aria-hidden className="h-3.5 w-3.5 shrink-0 text-blue-400 rtl:rotate-180" />{arabic ? 'العودة إلى التسجيلات' : 'Back to recordings'}{resultCount !== undefined ? ` (${resultCount})` : ''}</button> : null}
      {filterAction ? <div className="ms-auto shrink-0">{filterAction}</div> : null}
    </div> : null}
    <div dir={arabic ? 'rtl' : 'ltr'} className="grid min-w-0 items-start md:grid-cols-[minmax(0,1fr)_clamp(16rem,30%,24rem)]">
    {!suspended ? <RecordingPreview key={JSON.stringify([authorityKey, stopEpoch])} segment={segment} canPlayback={canPlayback} canReadEvents={canReadEvents} locale={locale} workspaceLayout
      autoPlay={autoPlay} onAutoPlayConsumed={onAutoPlayConsumed} actions={actions} fullscreenTarget={workspace}
      playerTitle={playerTitle} onOpenLive={onOpenLive} playbackNotice={playbackNotice} siteName={siteName} timeline={timeline} sideContent={rail}
      activeEvent={inspectedEvent?.key === eventsKey ? inspectedEvent : undefined} onVerifiedEvents={receiveEvents}
      startRequest={active && request?.key === sourceKey ? request : undefined}
      onStarted={() => { setStartedSource(sourceKey); setMessage(''); }}
      onStopped={() => setStartedSource(null)}
      onPositionUtc={at => setPosition(at)}
      onEnded={at => {
        const end = (segment as CatalogSegment).catalog?.capture?.to ?? (!(segment as CatalogSegment).catalog ? Date.parse(segment.end) : NaN);
        if (at !== null && Number.isFinite(end) && Math.abs(at - end) <= 250) void seekUtc(Math.round(end), true);
        else { setStartedSource(null); setMessage(arabic ? 'انتهى التشغيل.' : 'Playback finished.'); }
      }} /> : <>
        <div className="min-w-0 bg-black p-5 text-sm text-slate-300"><h2 id="recordings-player-heading" tabIndex={-1}>{playerTitle}</h2><p role="status">{arabic ? 'تم إيقاف التسجيل أثناء البث المباشر.' : 'Recording paused while Live is open.'}</p>{timeline}</div>
        <div className="min-w-0 border-t border-slate-800 bg-slate-900/60 p-3 md:border-s md:border-t-0">{rail}</div>
      </>}
    </div>
  </div>;
}

type SiblingKind = 'all' | 'continuous' | 'event_clip';

function RecordingClipRail({ segment, loadedSegments, siteName, locale, siblingKind, onKindChange, onSelect }: {
  segment: RecordingSegment; loadedSegments: RecordingSegment[]; siteName?: string; locale: string;
  siblingKind?: SiblingKind; onKindChange: (kind: SiblingKind) => void; onSelect: (file: RecordingSegment) => void;
}) {
  const arabic = locale.startsWith('ar');
  const activeKind = (segment as CatalogSegment).catalog?.kind;
  const shownKind = siblingKind ?? (activeKind === 'event_clip' ? 'event_clip' : 'all');
  const { groups, hasClips, hasContinuous, hasOther, timeFormat } = useMemo(() => {
    const cameraFiles = [...loadedSegments.filter(file => file.id !== segment.id), segment];
    const entries = cameraFiles.map(file => {
      const catalog = (file as CatalogSegment).catalog;
      const capturedAt = catalog ? catalog.capture?.from : Date.parse(file.start);
      const eventAt = catalog?.occurrence?.cameraId === catalog?.cameraId ? catalog?.occurrence?.occurredAt : undefined;
      const time = catalog?.kind === 'event_clip' ? eventAt ?? capturedAt : capturedAt;
      return { file, kind: catalog?.kind ?? 'unknown', at: time !== undefined && Number.isFinite(time) ? time : null };
    });
    const dateFormat = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' });
    const timeFormat = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const visible = entries.filter(entry => shownKind === 'all' || shownKind === entry.kind);
    const direction = shownKind === 'event_clip' ? -1 : 1;
    visible.sort((a, b) => a.at === null ? Number(b.at !== null) : b.at === null ? -1 : direction * (a.at - b.at));
    const groups = new Map<string, typeof visible>();
    for (const entry of visible) {
      const day = entry.at === null ? '' : dateFormat.format(entry.at);
      const group = groups.get(day);
      if (group) group.push(entry);
      else groups.set(day, [entry]);
    }
    return {
      groups, timeFormat,
      hasClips: entries.some(entry => entry.kind === 'event_clip'),
      hasContinuous: entries.some(entry => entry.kind === 'continuous'),
      hasOther: entries.some(entry => entry.kind === 'unknown'),
    };
  }, [loadedSegments, locale, segment, shownKind]);
  const title = shownKind === 'event_clip' ? (arabic ? 'مقاطع الأحداث' : 'AI clips') : (arabic ? 'تسجيلات الكاميرا' : 'Camera recordings');
  const showKinds = Number(hasClips) + Number(hasContinuous) + Number(hasOther) > 1 || groups.size === 0;
  const location = [siteName, segment.floorName, segment.zoneName].filter(Boolean).join(' › ');

  return <section aria-label={arabic ? 'تسجيلات الكاميرا المحملة' : 'Loaded camera recordings'} className="min-w-0 space-y-2">
    <h3 className="flex min-w-0 items-baseline gap-1.5 text-sm font-semibold [overflow-wrap:anywhere]">
      <Layers aria-hidden className="h-4 w-4 shrink-0 self-center text-blue-400" />
      <span className="text-blue-400">{title}</span><span aria-hidden className="text-slate-500">·</span>
      <span>{segment.cameraName || segment.cameraId}</span>
    </h3>
    {location ? <p className="text-xs text-slate-400 [overflow-wrap:anywhere]">{location}</p> : null}
    {showKinds ? <div role="group" aria-label={arabic ? 'نوع تسجيلات الكاميرا' : 'Camera recording type'} className="flex flex-wrap gap-1 rounded border border-slate-800 p-0.5 text-[11px]">
      <button type="button" aria-pressed={shownKind === 'all'} onClick={() => onKindChange('all')} className="rounded px-2 py-1.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground">{arabic ? 'الكل' : 'All'}</button>
      {hasContinuous ? <button type="button" aria-pressed={shownKind === 'continuous'} onClick={() => onKindChange('continuous')} className="rounded px-2 py-1.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground">{arabic ? 'مستمر' : 'Continuous'}</button> : null}
      {hasClips ? <button type="button" aria-pressed={shownKind === 'event_clip'} onClick={() => onKindChange('event_clip')} className="rounded px-2 py-1.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground">{arabic ? 'مقاطع أحداث' : 'AI Clips'}</button> : null}
    </div> : null}
    {groups.size ? <div className="max-h-64 space-y-3 overflow-y-auto overscroll-contain border-t border-slate-800 py-2 pe-1 md:max-h-[min(46dvh,30rem)]">
      {[...groups].map(([day, files]) => <div key={day}>
        {day ? <h4 className="mb-1 text-xs font-medium text-slate-300">{day}</h4> : null}
        <ul className="ms-1 space-y-1.5 border-s border-slate-700 ps-3">{files.map(({ file, kind, at }) => {
          const selected = file.id === segment.id;
          const item = (file as CatalogSegment).catalog;
          const label = file.label || (kind === 'event_clip' ? (arabic ? 'مقطع حدث' : 'AI event clip') : kind === 'continuous' ? (arabic ? 'تسجيل مستمر' : 'Continuous recording') : (arabic ? 'تسجيل' : 'Recording'));
          return <li key={file.id} className="relative">
            <span aria-hidden className={`absolute -start-[17px] top-1/2 h-2 w-2 -translate-y-1/2 rounded-full ${selected ? 'bg-blue-400' : 'bg-slate-500'}`} />
            <button type="button" aria-current={selected ? 'true' : undefined} disabled={selected} onClick={() => onSelect(file)} className={`grid w-full grid-cols-[minmax(4rem,40%)_minmax(0,1fr)] items-center gap-2 rounded-lg border p-1.5 text-start ${selected ? 'border-blue-500 bg-blue-600/20' : 'border-slate-800 hover:border-slate-600 hover:bg-slate-800/60'}`}>
              <TimelineStill file={file} arabic={arabic} emptyText={arabic ? 'لا توجد معاينة' : 'No preview'} />
              <span className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
                {at === null ? <span className="block text-[11px] text-slate-400">{arabic ? 'وقت الالتقاط غير معروف' : 'Capture time unavailable'}</span> : <time dateTime={new Date(at).toISOString()} className="block font-mono text-xs font-semibold text-slate-100">{timeFormat.format(at)}</time>}
                <span className="block text-xs text-slate-300">{label}</span>
                {item && (!item.media.playback || item.availability === 'unavailable') ? <span className="block text-[11px] text-slate-400">{arabic ? 'التشغيل غير متاح' : 'Playback unavailable'}</span> : null}
              </span>
            </button>
          </li>;
        })}</ul>
      </div>)}
    </div> : <p className="text-xs text-slate-400">{arabic ? 'لا توجد تسجيلات من هذا النوع في النتائج الحالية.' : 'No recordings of this type in the current results.'}</p>}
  </section>;
}
