'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Play, Pause, RefreshCw, Film, Maximize2, Minimize2, Radio, ShieldAlert, Sparkles, ChevronDown } from 'lucide-react';
import type { RecordingSegment } from '@veyviz/shared';
import type { CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import { Button } from '@/components/ui/button';
import { catalogMedia, type CatalogSegment } from './catalog';
import { RecordingEvents } from './recording-events';

const copy = {
  en: { play: 'Play recording', still: 'Recording preview', missing: 'Preview unavailable', denied: 'Playback is not allowed.', failed: 'Playback is unavailable. Try again.', retry: 'Refresh link', loading: 'Loading recording…', position: 'Recording position', events: 'Events', unavailable: 'Media is unavailable.' },
  ar: { play: 'تشغيل التسجيل', still: 'معاينة التسجيل', missing: 'المعاينة غير متاحة', denied: 'تشغيل التسجيل غير مسموح.', failed: 'التشغيل غير متاح. حاول مرة أخرى.', retry: 'تحديث الرابط', loading: 'جارٍ تحميل التسجيل…', position: 'موضع التسجيل', events: 'الأحداث', unavailable: 'الوسائط غير متاحة.' },
};

export function recordingPositionUtc(segment: Pick<RecordingSegment, 'start' | 'end'>, seconds: number) {
  const start = Date.parse(segment.start);
  const end = Date.parse(segment.end);
  const position = start + seconds * 1000;
  return Number.isFinite(seconds) && seconds >= 0 && Number.isFinite(start) && Number.isFinite(end)
    && end >= start && position <= end && position <= 8_640_000_000_000_000 ? new Date(position).toISOString() : null;
}

type PreviewContinuation = {
  startRequest?: { id: number; at: number };
  onStarted?: () => void; onStopped?: () => void; onPositionUtc?: (at: number) => void; onEnded?: (at: number | null) => void;
  workspaceLayout?: boolean; autoPlay?: boolean; onAutoPlayConsumed?: () => void;
  actions?: ReactNode; sideContent?: ReactNode; fullscreenTarget?: RefObject<HTMLDivElement>;
  playerTitle?: string; onOpenLive?: () => void; playbackNotice?: ReactNode; timeline?: ReactNode; siteName?: string;
  activeEvent?: { id: string }; onVerifiedEvents?: (events: CatalogOccurrence[]) => void;
};

export function RecordingPreview({ segment, canPlayback, canReadEvents = false, locale, ...continuation }: {
  segment: RecordingSegment;
  canPlayback: boolean;
  canReadEvents?: boolean;
  locale: string;
} & PreviewContinuation) {
  const text = copy[locale === 'ar' ? 'ar' : 'en'];
  // Key the session by source and permission, so a changed recording cannot inherit Play.
  const catalog = (segment as CatalogSegment).catalog;
  return <PreviewSession key={JSON.stringify([segment.id, catalog?.sourceOwner, catalog?.sourceId, segment.cameraId, segment.start, segment.end, segment.hasMedia, segment.vaultKey, canPlayback])} segment={segment} canPlayback={canPlayback} canReadEvents={canReadEvents} locale={locale} text={text} {...continuation} />;
}

function PreviewSession({ segment, canPlayback, canReadEvents, locale, text, startRequest, onStarted, onStopped, onPositionUtc, onEnded, workspaceLayout = false, autoPlay = false, onAutoPlayConsumed, actions, sideContent, fullscreenTarget, playerTitle, onOpenLive, playbackNotice, timeline, siteName, activeEvent, onVerifiedEvents }: {
  segment: RecordingSegment;
  canPlayback: boolean;
  canReadEvents: boolean;
  locale: string;
  text: typeof copy.en;
} & PreviewContinuation) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const alertDetailsRef = useRef<HTMLDetailsElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const knownCapture = !(segment as CatalogSegment).catalog || Boolean((segment as CatalogSegment).catalog?.capture);
  const targetSeconds = startRequest && knownCapture && startRequest.at >= Date.parse(segment.start) && startRequest.at < Date.parse(segment.end)
    ? (startRequest.at - Date.parse(segment.start)) / 1000 : null;
  const hasMedia = segment.hasMedia ?? Boolean(segment.vaultKey);
  const [started, setStarted] = useState((targetSeconds !== null || autoPlay) && canPlayback && hasMedia);
  const pendingSeek = useRef<number | null>(targetSeconds);
  const lastTarget = useRef(targetSeconds);
  const appliedRequest = useRef(startRequest?.id);
  const [attempt, setAttempt] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);
  const [stillMissing, setStillMissing] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [overlayEnabled, setOverlayEnabled] = useState(true);
  const [overlaySize, setOverlaySize] = useState<{ width: number; height: number } | null>(null);
  const catalog = (segment as CatalogSegment).catalog;
  const occurrence = catalog?.occurrence?.cameraId === segment.cameraId ? catalog.occurrence : null;
  const frame = canReadEvents && catalog?.events.authorized ? occurrence?.recordingFrame : undefined;
  const overlayTimeMs = catalog?.sourceOwner === 'alerts' && catalog.kind === 'event_clip' ? frame?.clipOffsetMs : undefined;
  const utcPosition = catalog && !catalog.capture ? null : recordingPositionUtc(segment, position);
  const media = catalogMedia(segment);
  const clip = media.clip;
  const markers = canReadEvents ? (segment.alertMarkers ?? []).filter(marker => Number.isFinite(Date.parse(marker.at))) : [];

  useEffect(() => { if (activeEvent && alertDetailsRef.current) alertDetailsRef.current.open = true; }, [activeEvent]);
  useEffect(() => { if (autoPlay) onAutoPlayConsumed?.(); }, [autoPlay, onAutoPlayConsumed]);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === (fullscreenTarget?.current ?? canvasRef.current));
    document.addEventListener('fullscreenchange', sync);
    sync();
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [fullscreenTarget]);

  useEffect(() => {
    setOverlaySize(null);
    const video = videoRef.current;
    // A timeupdate tick is not proof that the indicated frame was displayed.
    if (!video || !canPlayback || error || !overlayEnabled || overlayTimeMs === undefined ||
        typeof video.requestVideoFrameCallback !== 'function' || typeof video.cancelVideoFrameCallback !== 'function') return;
    let callback: number;
    const paint: VideoFrameRequestCallback = (_now, metadata) => {
      const width = video.videoWidth, height = video.videoHeight;
      if (pendingSeek.current === null && !video.seeking && width > 0 && height > 0 &&
          Math.abs(metadata.mediaTime * 1000 - overlayTimeMs) <= 1) {
        setOverlaySize(previous => previous?.width === width && previous.height === height ? previous : { width, height });
      } else setOverlaySize(null);
      callback = video.requestVideoFrameCallback(paint);
    };
    const hide = () => setOverlaySize(null);
    callback = video.requestVideoFrameCallback(paint);
    video.addEventListener('seeking', hide);
    return () => {
      video.cancelVideoFrameCallback(callback);
      video.removeEventListener('seeking', hide);
    };
  }, [started, attempt, canPlayback, error, overlayEnabled, overlayTimeMs]);

  function completePendingSeek(video: HTMLVideoElement) {
    const seconds = pendingSeek.current;
    if (error || seconds === null || video.readyState < 2 || Math.abs(video.currentTime - seconds) > 0.25) return;
    let seekable = false;
    for (let i = 0; i < video.seekable.length; i += 1) if (seconds >= video.seekable.start(i) && seconds <= video.seekable.end(i)) seekable = true;
    if (!seekable) return;
    pendingSeek.current = null; setPosition(video.currentTime); setReady(true);
    void video.play().catch(() => { setError(true); setReady(false); onStopped?.(); });
  }

  function applyPendingSeek(video: HTMLVideoElement) {
    const seconds = pendingSeek.current;
    if (error || seconds === null) return;
    if (Number.isFinite(video.duration) && seconds > video.duration) { setError(true); setReady(false); video.pause(); onStopped?.(); return; }
    for (let i = 0; i < video.seekable.length; i += 1) {
      if (seconds >= video.seekable.start(i) && seconds <= video.seekable.end(i)) {
        if (Math.abs(video.currentTime - seconds) <= 0.05 && video.readyState >= 2 && !video.seeking) completePendingSeek(video);
        else if (Math.abs(video.currentTime - seconds) > 0.05) video.currentTime = seconds;
        return;
      }
    }
  }

  useEffect(() => {
    if (!startRequest || appliedRequest.current === startRequest.id || targetSeconds === null || !canPlayback) return;
    appliedRequest.current = startRequest.id; pendingSeek.current = targetSeconds; lastTarget.current = targetSeconds;
    setError(false); setReady(false); setStarted(true);
    const video = videoRef.current;
    if (video) { video.pause(); applyPendingSeek(video); }
    // A user continuation request is keyed by its ID; display-name refreshes cannot replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startRequest?.id, canPlayback]);

  useEffect(() => {
    if (!started || pendingSeek.current === null) return;
    const timer = setTimeout(() => { if (pendingSeek.current !== null) { videoRef.current?.pause(); setError(true); setReady(false); onStopped?.(); } }, 10_000);
    return () => clearTimeout(timer);
  }, [started, attempt, startRequest?.id]);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (!video) return;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [started, attempt]);

  function seek(seconds: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(seconds)) return;
    for (let i = 0; i < video.seekable.length; i += 1) {
      if (seconds >= video.seekable.start(i) && seconds <= video.seekable.end(i)) {
        video.currentTime = seconds;
        return;
      }
    }
  }

  const ar = locale.startsWith('ar');
  const kind = catalog?.kind;
  const fullscreenControl = (
    <Button type="button" size="sm" variant="secondary" className={`h-6 gap-1 ${workspaceLayout ? 'bg-slate-800 px-2.5 text-white hover:bg-slate-700' : 'absolute end-3 top-3'}`} onClick={() => {
      const target = fullscreenTarget?.current ?? canvasRef.current;
      if (document.fullscreenElement === target) void document.exitFullscreen?.().catch(() => undefined);
      else void target?.requestFullscreen?.().catch(() => undefined);
    }}>{fullscreen ? <Minimize2 aria-hidden className="h-3.5 w-3.5" /> : <Maximize2 aria-hidden className="h-3.5 w-3.5" />}{fullscreen ? (ar ? 'إنهاء ملء الشاشة' : 'Exit Full Screen') : (ar ? 'ملء الشاشة' : 'Full Screen')}</Button>
  );
  const detailsHeading = <><ShieldAlert aria-hidden className="h-4 w-4" />{ar ? 'تفاصيل التنبيه' : 'Alert Details'}</>;
  const detailsContent = <>
    {markers.length ? <div className="space-y-2"><ul className="space-y-1">{markers.map(marker => {
      const seconds = (Date.parse(marker.at) - Date.parse(segment.start)) / 1000;
      return <li key={marker.id} className="flex flex-wrap items-center gap-2 text-sm"><span>{marker.type}</span><time dateTime={marker.at}>{new Date(marker.at).toLocaleString(locale)}</time>{started && ready && seconds >= 0 && seconds <= duration ? <Button variant="ghost" size="sm" onClick={() => seek(seconds)} aria-label={`${text.position}: ${marker.type}`}>{Math.floor(seconds)} s</Button> : null}</li>;
    })}</ul></div> : null}
    {catalog && canReadEvents ? <RecordingEvents segment={segment} locale={locale} initialOpen
      compact={workspaceLayout} siteName={siteName} activeEventId={activeEvent?.id} onVerifiedEvents={onVerifiedEvents}
      seekWindow={started && ready && catalog.capture && duration > 0 ? { from: catalog.capture.from, to: Math.min(catalog.capture.to, catalog.capture.from + duration * 1000) } : undefined}
      onSeekUtc={started && ready && catalog.capture ? at => seek((at - catalog.capture!.from) / 1000) : undefined} /> : null}
    {!canReadEvents ? <p className="text-muted-foreground text-xs">{locale === 'ar' ? 'الأحداث غير متاحة لهذا الحساب.' : 'Events are unavailable for this account.'}</p> : null}
  </>;

  return (
    <div className={workspaceLayout ? 'contents' : 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)]'} dir={ar ? 'rtl' : 'ltr'}>
      <div className={workspaceLayout ? 'min-w-0' : 'min-w-0 space-y-3'}>
      {workspaceLayout ? <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-4 py-2.5 text-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {kind === 'continuous' || kind === 'event_clip' ? <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase text-white ${kind === 'continuous' ? 'bg-blue-600' : 'bg-rose-600'}`}>{kind === 'continuous' ? (ar ? 'تسجيل مستمر' : 'Continuous Recording') : (ar ? 'مقطع حدث' : 'AI Event Clip')}</span> : null}
          <h2 id="recordings-player-heading" tabIndex={-1} className="min-w-0 text-xs font-bold text-white [overflow-wrap:anywhere]">{playerTitle ?? segment.label ?? (ar ? 'تسجيل' : 'Recording')}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenLive ? <Button type="button" size="sm" variant="outline" aria-label={`${ar ? 'مباشر' : 'Live'} (${segment.cameraName || segment.cameraId})`} className="h-6 gap-1.5 border-rose-500/40 bg-rose-600/20 px-2.5 text-rose-300 hover:bg-rose-600 hover:text-white" onClick={onOpenLive}><Radio aria-hidden className="h-3.5 w-3.5" />{ar ? 'مباشر' : 'Live'}</Button> : null}
          {fullscreenControl}
        </div>
      </header> : null}
      {playbackNotice}
      <div ref={canvasRef} className={`relative aspect-video overflow-hidden bg-slate-950 ${workspaceLayout ? 'border-b border-slate-800' : 'rounded-xl border border-border/60'}`}>
        {started && canPlayback && hasMedia ? (
          <video
            key={attempt}
            ref={videoRef}
            className={`h-full w-full object-contain ${pendingSeek.current !== null ? 'invisible' : ''}`}
            src={attempt ? `${clip}?retry=${attempt}` : clip}
            controls={!workspaceLayout} autoPlay={pendingSeek.current === null} playsInline preload={pendingSeek.current !== null ? 'auto' : 'none'}
            onLoadedMetadata={event => {
              const value = event.currentTarget.duration;
              setDuration(Number.isFinite(value) && value > 0 ? value : 0);
              event.currentTarget.playbackRate = speed;
              applyPendingSeek(event.currentTarget);
            }}
            onLoadedData={event => { if (pendingSeek.current !== null) applyPendingSeek(event.currentTarget); else setReady(true); }}
            onProgress={event => applyPendingSeek(event.currentTarget)}
            onCanPlay={event => applyPendingSeek(event.currentTarget)}
            onTimeUpdate={event => {
              if (pendingSeek.current !== null) return;
              setPosition(event.currentTarget.currentTime);
              const at = knownCapture ? recordingPositionUtc(segment, event.currentTarget.currentTime) : null;
              if (at) onPositionUtc?.(Date.parse(at));
            }}
            onSeeked={event => { completePendingSeek(event.currentTarget); setPosition(event.currentTarget.currentTime); }}
            onEnded={event => { if (!ready || pendingSeek.current !== null) return; const at = knownCapture ? recordingPositionUtc(segment, event.currentTarget.currentTime) : null; onEnded?.(at ? Date.parse(at) : null); }}
            onError={() => { setError(true); setReady(false); onStopped?.(); }}
            onPlay={() => { setPlaying(true); onStarted?.(); }}
            onPause={() => setPlaying(false)}
          />
        ) : !stillMissing && media.thumbnail ? (
          // A still is the only media element mounted before an explicit Play action.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={media.thumbnail} alt={text.still} className="h-full w-full object-contain" onError={() => setStillMissing(true)} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-300"><Film aria-hidden className="h-8 w-8" /><span>{text.missing}</span></div>
        )}
        {!started && canPlayback && hasMedia ? (
          <Button className="absolute bottom-4 start-1/2 -translate-x-1/2 gap-2 rtl:translate-x-1/2" onClick={() => { setStarted(true); onStarted?.(); }}><Play className="h-4 w-4" aria-hidden />{text.play}</Button>
        ) : null}
        {overlayTimeMs !== undefined ? <Button type="button" size="sm" variant={overlayEnabled ? 'default' : 'secondary'} className={`absolute end-3 z-10 h-7 gap-1 ${workspaceLayout ? 'top-3' : 'top-12'}`} aria-pressed={overlayEnabled} onClick={() => setOverlayEnabled(value => !value)}>
          <Sparkles aria-hidden className="h-4 w-4" />{locale === 'ar' ? 'مربع الكشف' : 'AI Bounding Box'}: {overlayEnabled ? 'ON' : 'OFF'}
        </Button> : null}
        {canPlayback && ready && !error && overlayEnabled && frame && overlaySize ? (
          <svg role="img" aria-label={frame.label || (locale === 'ar' ? 'مربع الكشف' : 'AI detection box')} viewBox={`0 0 ${overlaySize.width} ${overlaySize.height}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 h-full w-full">
            <rect x={frame.box.x * overlaySize.width} y={frame.box.y * overlaySize.height} width={frame.box.width * overlaySize.width} height={frame.box.height * overlaySize.height} vectorEffect="non-scaling-stroke" strokeWidth="2" className="fill-rose-500/15 stroke-rose-500" />
            {frame.label ? <text x={frame.box.x * overlaySize.width + 3} y={Math.max(0.017, frame.box.y - 0.012) * overlaySize.height} fontSize={0.019 * overlaySize.height} strokeWidth={0.01 * overlaySize.height} strokeLinejoin="round" paintOrder="stroke" className="fill-white stroke-rose-600 font-mono font-bold">{frame.label}</text> : null}
          </svg>
        ) : null}
        {ready && utcPosition ? <time dateTime={utcPosition} className="pointer-events-none absolute start-3 top-3 rounded border border-slate-700 bg-slate-950/90 px-2 py-1 font-mono text-[10px] text-slate-100" dir="ltr">{utcPosition} UTC</time> : null}
        {!workspaceLayout ? fullscreenControl : null}
      </div>
      {!canPlayback ? <p role="alert" className="text-sm">{text.denied}</p> : !hasMedia ? <p role="status" className="text-sm">{text.unavailable}</p> : null}
      {started && !ready && !error ? <p role="status" className="text-muted-foreground text-sm">{text.loading}</p> : null}
      {started && error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span>{text.failed}</span><Button variant="outline" size="sm" onClick={() => { pendingSeek.current = lastTarget.current; setError(false); setReady(false); setPosition(0); setDuration(0); setAttempt(value => value + 1); onStarted?.(); }}><RefreshCw className="me-2 h-4 w-4" aria-hidden />{text.retry}</Button></div> : null}
      {started && ready && duration > 0 ? (
        <div className="space-y-2 border-y border-slate-800 bg-[#111827] p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" aria-label={playing ? (locale === 'ar' ? 'إيقاف مؤقت' : 'Pause') : (locale === 'ar' ? 'استئناف' : 'Resume playback')} onClick={() => {
              const video = videoRef.current;
              if (!video) return;
              if (video.paused) void video.play().catch(() => { setError(true); setReady(false); onStopped?.(); });
              else video.pause();
            }}>{playing ? <Pause aria-hidden className="h-4 w-4" /> : <Play aria-hidden className="h-4 w-4" />}</Button>
            <div role="group" aria-label={locale === 'ar' ? 'سرعة التشغيل' : 'Playback speed'} className="border-border inline-flex rounded-lg border p-0.5">
              {[1, 2, 4, 8].map(value => <Button key={value} type="button" size="sm" variant={speed === value ? 'default' : 'ghost'} aria-pressed={speed === value} onClick={() => { if (videoRef.current) videoRef.current.playbackRate = value; setSpeed(value); }}>{value}×</Button>)}
            </div>
          </div>
          <label className={workspaceLayout && knownCapture && onVerifiedEvents ? 'sr-only focus-within:not-sr-only' : 'block text-xs'}>{text.position}
            <input aria-label={text.position} aria-valuetext={utcPosition ?? `${Math.floor(position)} s`} type="range" min={0} max={duration} step={0.1} value={Math.min(position, duration)} onChange={event => seek(Number(event.target.value))} onKeyDown={event => {
              const current = videoRef.current?.currentTime ?? position;
              const key = event.key;
              const target = key === 'Home' ? 0 : key === 'End' ? duration : key === 'PageDown' ? current - duration / 10 : key === 'PageUp' ? current + duration / 10 : undefined;
              if (target === undefined) return;
              event.preventDefault();
              seek(Math.min(duration, Math.max(0, target)));
            }} className="mt-2 min-h-11 w-full" />
          </label>
          <output className="text-muted-foreground font-mono text-xs">{Math.floor(position)} / {Math.floor(duration)} s</output>
        </div>
      ) : null}
      {timeline ? <div className="min-w-0 bg-slate-900">{timeline}</div> : null}
      </div>
      <aside aria-label={text.events} className={workspaceLayout ? 'min-w-0 space-y-3 border-t border-slate-800 bg-slate-900/60 p-3 md:border-s md:border-t-0' : 'border-border bg-card min-w-0 space-y-4 rounded-xl border p-4'}>
      {sideContent}
      {workspaceLayout ? <details ref={alertDetailsRef} className="group border-y border-slate-800">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded px-1 py-2 text-xs font-bold text-blue-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 sm:min-h-0 [&::-webkit-details-marker]:hidden">
          {detailsHeading}<ChevronDown aria-hidden className="ms-auto h-4 w-4 shrink-0 group-open:rotate-180" />
        </summary>
        <div className="space-y-2 pb-2">{detailsContent}</div>
      </details> : <>
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-blue-400">{detailsHeading}</h3>
        {detailsContent}
      </>}
      {actions}
      </aside>
    </div>
  );
}
