'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import type { CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import type { RecordingSegment } from '@veyviz/shared';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { readCatalogSelection, catalogSource, type CatalogSegment } from './catalog';
import { readCatalogPage } from './use-recording-workspace-data';
import { RecordingPreview } from './recording-preview';
import { loadedRecordingCoverage, RecordingTimeline } from './recording-timeline';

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

/** Continuation exists only in this mounted, explicitly started saved-file session. */
export function RecordingFilePlayback({ segment, loadedSegments, locale, canPlayback, canReadEvents, filters, onSelect, onTransition, autoPlay = false, onAutoPlayConsumed, onBack, resultCount, siteName, playerTitle, onOpenLive, actions, suspended = false }: {
  segment: RecordingSegment; loadedSegments: RecordingSegment[]; locale: string; canPlayback: boolean; canReadEvents: boolean;
  filters: RecordingFileFilters; onSelect: (segment: RecordingSegment) => void; onTransition: (segment: RecordingSegment) => boolean;
  autoPlay?: boolean; onAutoPlayConsumed?: () => void;
  onBack?: () => void; actions?: ReactNode;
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
  const [siblingKind, setSiblingKind] = useState<'all' | 'continuous' | 'event_clip'>('all');
  const [timelineZoom, setTimelineZoom] = useState<{ scope: string; value: number }>();
  const [inspectedEvent, setInspectedEvent] = useState<{ key: string; id: string }>();
  const [verifiedEvents, setVerifiedEvents] = useState<{ key: string; events: CatalogOccurrence[] }>();
  const { catalog: clip, continuousContext } = segment as CatalogSegment;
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
        target = (!ended && eligible(segment) ? recordingFileAtUtc([segment], segment.cameraId, at) : null) ?? recordingFileAtUtc([...loadedSegments.filter(file => file.id !== segment.id), segment].filter(eligible), segment.cameraId, at, ended ? segment.id : undefined);
        if (!target && !ended) {
          // One bounded metadata page, with current lineage/kind filters; never scan the library or infer absence.
          const query = new URLSearchParams({ cameraId: segment.cameraId, from: String(at), to: String(at), limit: '100', includeFidelity: '1' });
          for (const field of ['siteId', 'floorId', 'zoneId', 'kind'] as const) if (filters[field]) query.set(field, filters[field]!);
          const response = await authenticatedFetch(scope, `/web-api/recording-catalog?${query}`, { cache: 'no-store', signal: controller.signal });
          if (!response.ok) { denied = response.status === 401 || response.status === 403; throw new Error('catalog unavailable'); }
          const page = readCatalogPage(await response.json());
          target = recordingFileAtUtc(page.segments.filter(eligible), segment.cameraId, at);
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
      if (!confirmed || (jump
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

  const selectFile = (file: RecordingSegment) => { pending.current?.abort(); setStartedSource(null); setRequest(undefined); setStopEpoch(value => value + 1); onSelect(file); };
  const siblings = [...loadedSegments.filter(file => file.cameraId === segment.cameraId && file.id !== segment.id), segment]
    .filter(file => siblingKind === 'all' || ((file as CatalogSegment).catalog?.kind ?? 'unknown') === siblingKind)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const timeline = <RecordingTimeline segment={segment} loadedSegments={loadedSegments} locale={locale} canReadEvents={canReadEvents} onSelect={selectFile} compact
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

  return <div id="recordings-file-workspace" ref={workspace} className="min-w-0 fullscreen:overflow-y-auto fullscreen:bg-[#0b1220]">
    {onBack ? <div className="border-b border-slate-800 px-3 py-1.5">
      <button type="button" onClick={onBack} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"><ArrowLeft aria-hidden className="h-3.5 w-3.5 text-blue-400 rtl:rotate-180" />{arabic ? 'العودة إلى التسجيلات' : 'Back to recordings'}{resultCount !== undefined ? ` (${resultCount})` : ''}</button>
    </div> : null}
    <div dir={arabic ? 'rtl' : 'ltr'} className="grid min-w-0 items-start md:grid-cols-[minmax(0,1fr)_minmax(15rem,19rem)] xl:grid-cols-[minmax(11rem,1fr)_minmax(0,2.6fr)_minmax(15rem,1.2fr)]">
    {!suspended ? <RecordingPreview key={JSON.stringify([authorityKey, stopEpoch])} segment={segment} canPlayback={canPlayback} canReadEvents={canReadEvents} locale={locale} workspaceLayout
      autoPlay={autoPlay} onAutoPlayConsumed={onAutoPlayConsumed} actions={actions} fullscreenTarget={workspace}
      playerTitle={playerTitle} onOpenLive={onOpenLive} playbackNotice={playbackNotice} siteName={siteName} timeline={timeline}
      activeEventId={inspectedEvent?.key === eventsKey ? inspectedEvent.id : undefined} onVerifiedEvents={receiveEvents}
      startRequest={active && request?.key === sourceKey ? request : undefined}
      onStarted={() => { setStartedSource(sourceKey); setMessage(''); }}
      onStopped={() => setStartedSource(null)}
      onPositionUtc={at => setPosition(at)}
      onEnded={at => {
        const end = (segment as CatalogSegment).catalog?.capture?.to ?? (!(segment as CatalogSegment).catalog ? Date.parse(segment.end) : NaN);
        if (at !== null && Number.isFinite(end) && Math.abs(at - end) <= 250) void seekUtc(Math.round(end), true);
        else { setStartedSource(null); setMessage(arabic ? 'انتهى التشغيل.' : 'Playback finished.'); }
      }} /> : <div className="min-w-0 bg-black p-5 text-sm text-slate-300 xl:col-start-2"><h2 id="recordings-player-heading" tabIndex={-1}>{playerTitle}</h2><p role="status">{arabic ? 'تم إيقاف التسجيل أثناء البث المباشر.' : 'Recording paused while Live is open.'}</p>{timeline}</div>}
    <aside aria-label={arabic ? 'تسجيلات الكاميرا المحملة' : 'Loaded camera recordings'} className="min-w-0 border-y border-slate-800 bg-slate-900/60 md:col-span-2 xl:col-span-1 xl:col-start-1 xl:row-start-1 xl:border-e xl:border-y-0">
      <div className="space-y-2 border-b border-slate-800 bg-slate-950/60 p-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-blue-400">{arabic ? 'الكاميرا المحددة' : 'Selected Camera'}</p>
        <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-1">
          <h3 className="text-sm font-bold text-white [overflow-wrap:anywhere]">{segment.cameraName || segment.cameraId}</h3>
        </div>
        {siteName || segment.floorName ? <p className="truncate text-[11px] text-slate-400">{[siteName, segment.floorName?.split('·')[0].trim()].filter(Boolean).join(' › ')}</p> : null}
      </div>
      <div role="group" aria-label={arabic ? 'نوع تسجيلات الكاميرا' : 'Camera recording type'} className="grid grid-cols-3 rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
        {(['all', 'continuous', 'event_clip'] as const).map(kind => <button key={kind} type="button" aria-pressed={siblingKind === kind} onClick={() => setSiblingKind(kind)} className={`rounded px-2 py-1.5 ${siblingKind === kind ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
          {kind === 'all' ? (arabic ? 'الكل' : 'All') : kind === 'event_clip' ? (arabic ? 'مقاطع أحداث' : 'AI Clips') : (arabic ? 'مستمر' : 'Continuous')}
        </button>)}
      </div>
      </div>
      <ul className="max-h-64 space-y-2 overflow-y-auto p-2.5 xl:max-h-[30rem]">{siblings.map(file => {
        const catalog = (file as CatalogSegment).catalog;
        const valid = (!catalog || catalog.capture !== null) && Number.isFinite(Date.parse(file.start)) && Number.isFinite(Date.parse(file.end));
        return <li key={file.id}><button type="button" aria-current={file.id === segment.id ? 'true' : undefined} disabled={file.id === segment.id} onClick={() => selectFile(file)} className={`w-full rounded-xl border p-3 text-start text-xs ${file.id === segment.id ? 'border-blue-500 bg-blue-600/20 ring-1 ring-blue-400' : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'}`}>
          <span className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${catalog?.kind === 'event_clip' ? 'border-rose-500/30 bg-rose-500/15 text-rose-300' : 'border-blue-500/30 bg-blue-500/15 text-blue-300'}`}>{catalog?.kind === 'event_clip' ? (arabic ? 'مقطع حدث' : 'AI Event Clip') : catalog?.kind === 'continuous' ? (arabic ? 'مستمر' : 'Continuous Stream') : (arabic ? 'تسجيل' : 'Recording')}</span>
          <span className="mt-1 block font-semibold">{file.label || (arabic ? 'تسجيل' : 'Recording')}</span>
          <span dir="auto" className="text-muted-foreground mt-1 block">{valid ? `${new Date(file.start).toLocaleString(locale)} — ${new Date(file.end).toLocaleString(locale)}` : (arabic ? 'وقت الالتقاط غير معروف' : 'Capture time unavailable')}</span>
        </button></li>;
      })}</ul>
    </aside>
    </div>
  </div>;
}
