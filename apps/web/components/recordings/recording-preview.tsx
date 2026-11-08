'use client';

import { useEffect, useRef, useState } from 'react';
import { Play, RefreshCw, Film } from 'lucide-react';
import type { RecordingSegment } from '@veyviz/shared';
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

type PreviewContinuation = { startRequest?: { id: number; at: number }; onStarted?: () => void; onStopped?: () => void; onPositionUtc?: (at: number) => void; onEnded?: (at: number | null) => void };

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

function PreviewSession({ segment, canPlayback, canReadEvents, locale, text, startRequest, onStarted, onStopped, onPositionUtc, onEnded }: {
  segment: RecordingSegment;
  canPlayback: boolean;
  canReadEvents: boolean;
  locale: string;
  text: typeof copy.en;
} & PreviewContinuation) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const knownCapture = !(segment as CatalogSegment).catalog || Boolean((segment as CatalogSegment).catalog?.capture);
  const targetSeconds = startRequest && knownCapture && startRequest.at >= Date.parse(segment.start) && startRequest.at < Date.parse(segment.end)
    ? (startRequest.at - Date.parse(segment.start)) / 1000 : null;
  const [started, setStarted] = useState(targetSeconds !== null && canPlayback);
  const pendingSeek = useRef<number | null>(targetSeconds);
  const lastTarget = useRef(targetSeconds);
  const appliedRequest = useRef(startRequest?.id);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);
  const [stillMissing, setStillMissing] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const catalog = (segment as CatalogSegment).catalog;
  const utcPosition = catalog && !catalog.capture ? null : recordingPositionUtc(segment, position);
  const hasMedia = segment.hasMedia ?? Boolean(segment.vaultKey);
  const media = catalogMedia(segment);
  const clip = media.clip;
  const markers = canReadEvents ? (segment.alertMarkers ?? []).filter(marker => Number.isFinite(Date.parse(marker.at))) : [];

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

  return (
    <div className="space-y-3" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <div className="border-border/60 relative aspect-video overflow-hidden rounded-xl border bg-black">
        {started && canPlayback && hasMedia ? (
          <video
            key={attempt}
            ref={videoRef}
            className={`h-full w-full ${pendingSeek.current !== null ? 'invisible' : ''}`}
            src={attempt ? `${clip}?retry=${attempt}` : clip}
            controls autoPlay={pendingSeek.current === null} playsInline preload={pendingSeek.current !== null ? 'auto' : 'none'}
            onLoadedMetadata={event => {
              const value = event.currentTarget.duration;
              setDuration(Number.isFinite(value) && value > 0 ? value : 0);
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
            onPlay={() => onStarted?.()}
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
      </div>
      {!canPlayback ? <p role="alert" className="text-sm">{text.denied}</p> : !hasMedia ? <p role="status" className="text-sm">{text.unavailable}</p> : null}
      {started && !ready && !error ? <p role="status" className="text-muted-foreground text-sm">{text.loading}</p> : null}
      {started && error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span>{text.failed}</span><Button variant="outline" size="sm" onClick={() => { pendingSeek.current = lastTarget.current; setError(false); setReady(false); setPosition(0); setDuration(0); setAttempt(value => value + 1); onStarted?.(); }}><RefreshCw className="me-2 h-4 w-4" aria-hidden />{text.retry}</Button></div> : null}
      {started && ready && duration > 0 ? (
        <div className="space-y-2">
          <label className="block text-xs">{text.position}
            <input aria-label={text.position} aria-valuetext={utcPosition ?? `${Math.floor(position)} s`} type="range" min={0} max={duration} step={0.1} value={Math.min(position, duration)} onChange={event => seek(Number(event.target.value))} className="mt-2 min-h-11 w-full" />
          </label>
          <output className="text-muted-foreground text-xs">{Math.floor(position)} / {Math.floor(duration)} s</output>
          {utcPosition ? <p className="text-muted-foreground text-xs"><time dateTime={utcPosition}>{utcPosition} UTC</time></p> : null}
        </div>
      ) : null}
      {markers.length ? <div className="space-y-2"><h3 className="text-sm font-medium">{text.events}</h3><ul className="space-y-1">{markers.map(marker => {
        const seconds = (Date.parse(marker.at) - Date.parse(segment.start)) / 1000;
        return <li key={marker.id} className="flex flex-wrap items-center gap-2 text-sm"><span>{marker.type}</span><time dateTime={marker.at}>{new Date(marker.at).toLocaleString(locale)}</time>{started && ready && seconds >= 0 && seconds <= duration ? <Button variant="ghost" size="sm" onClick={() => seek(seconds)} aria-label={`${text.position}: ${marker.type}`}>{Math.floor(seconds)} s</Button> : null}</li>;
      })}</ul></div> : null}
      {catalog && canReadEvents ? <RecordingEvents segment={segment} locale={locale}
        seekWindow={started && ready && catalog.capture && duration > 0 ? { from: catalog.capture.from, to: Math.min(catalog.capture.to, catalog.capture.from + duration * 1000) } : undefined}
        onSeekUtc={started && ready && catalog.capture ? at => seek((at - catalog.capture!.from) / 1000) : undefined} /> : null}
    </div>
  );
}
