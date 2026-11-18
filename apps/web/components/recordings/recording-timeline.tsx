'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import type { RecordingSegment } from '@veyviz/shared';
import { Button } from '@/components/ui/button';
import { catalogMedia, type CatalogSegment } from './catalog';

export function TimelineStill({ file, arabic, emptyText }: { file: RecordingSegment; arabic: boolean; emptyText?: string }) {
  const [failed, setFailed] = useState(false);
  const url = catalogMedia(file as CatalogSegment).thumbnail;
  useEffect(() => setFailed(false), [file.id, url]);
  return <span className="bg-muted flex aspect-video w-full items-center justify-center overflow-hidden rounded-md">
    {url && !failed ? (
      // Existing authenticated still only: selecting a file never starts playback.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} />
    ) : <span className="text-muted-foreground flex flex-col items-center gap-0.5 p-1 text-center text-[11px]"><Film aria-hidden className="h-4 w-4" />{emptyText ?? (arabic ? 'الصورة المصغرة غير متاحة' : 'Thumbnail unavailable')}</span>}
  </span>;
}

export function loadedRecordingCoverage(segments: RecordingSegment[], cameraId: string) {
  const files = segments.filter(segment => (!(segment as CatalogSegment).catalog || Boolean((segment as CatalogSegment).catalog?.capture)) && segment.cameraId === cameraId && Number.isFinite(Date.parse(segment.start))
    && Number.isFinite(Date.parse(segment.end)) && Date.parse(segment.end) >= Date.parse(segment.start))
    .map(segment => ({ segment, from: Date.parse(segment.start), to: Date.parse(segment.end) }))
    .sort((a, b) => a.from - b.from || a.to - b.to || a.segment.id.localeCompare(b.segment.id));
  const gaps: Array<{ from: number; to: number }> = [];
  let through = files[0]?.to ?? 0;
  for (const file of files.slice(1)) {
    if (file.from > through) gaps.push({ from: through, to: file.from });
    through = Math.max(through, file.to);
  }
  return { files, gaps, from: files[0]?.from, to: files.length ? through : undefined };
}

type TimelineZoomPreference = { scope: string; value: number };

export function RecordingTimeline({ segment, loadedSegments, locale, onSelect, seekFrom, seekTo, positionUtc, canSeekUtc = false, canReadEvents = false, onSeekUtc, compact = false, verifiedEvents, onSelectEvent, zoomPreference, onZoomChange }: {
  segment: RecordingSegment;
  loadedSegments: RecordingSegment[];
  locale: string;
  onSelect: (segment: RecordingSegment) => void;
  seekFrom?: number;
  seekTo?: number;
  positionUtc?: number;
  canSeekUtc?: boolean;
  canReadEvents?: boolean;
  onSeekUtc?: (at: number) => void;
  compact?: boolean;
  verifiedEvents?: { eventId: string; cameraId: string; occurredAt: number; typeLabel: string | null; typeKey: string; severity: string }[];
  onSelectEvent?: (id: string) => void;
  zoomPreference?: TimelineZoomPreference;
  onZoomChange?: (preference: TimelineZoomPreference) => void;
}) {
  const arabic = locale.startsWith('ar');
  const coverage = useMemo(() => loadedRecordingCoverage([
    ...loadedSegments.filter(item => item.id !== segment.id), segment,
  ], segment.cameraId), [loadedSegments, segment]);
  const format = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  }), [locale]);
  const lower = seekFrom ?? coverage.from;
  const upper = seekTo ?? coverage.to;
  const [selectedUtc, setSelectedUtc] = useState(lower);
  const [localZoom, setLocalZoom] = useState(1);
  const zoomScope = JSON.stringify([segment.cameraId, lower, upper]);
  const zoom = onZoomChange ? (zoomPreference?.scope === zoomScope ? zoomPreference.value : 1) : localZoom;
  const setZoom = (value: number) => {
    if (onZoomChange) onZoomChange({ scope: zoomScope, value });
    else setLocalZoom(value);
  };
  const dragging = useRef<number | null>(null);
  useEffect(() => { dragging.current = null; }, [segment.id, segment.cameraId, lower, upper, canSeekUtc]);
  useEffect(() => setSelectedUtc(lower), [lower, upper, segment.cameraId]);
  useEffect(() => setLocalZoom(1), [segment.cameraId, lower, upper]);
  const axisFrom = lower ?? coverage.from, axisTo = upper ?? coverage.to;
  const tickFormat = useMemo(() => {
    const multipleDays = axisFrom !== undefined && axisTo !== undefined
      && (axisTo - axisFrom >= 86_400_000 || new Date(axisFrom).toDateString() !== new Date(axisTo).toDateString());
    return new Intl.DateTimeFormat(locale, multipleDays
      ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }
      : { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }, [locale, axisFrom, axisTo]);
  if (axisFrom === undefined || axisTo === undefined) return null;
  const span = Math.max(axisTo - axisFrom, 1);
  const label = arabic ? 'المخطط الزمني للتسجيلات' : 'Recording timeline';
  const legacyMarkers = compact ? (segment.alertMarkers ?? []).map(marker => ({ ...marker, atUtc: Date.parse(marker.at) }))
    : coverage.files.flatMap(({ segment: file }) => (file.alertMarkers ?? []).map(marker => ({ ...marker, atUtc: Date.parse(marker.at) })));
  const markers = canReadEvents ? [...(verifiedEvents?.filter(event => event.cameraId === segment.cameraId).map(event => ({
    id: event.eventId, type: event.typeLabel || event.typeKey, severity: event.severity.toLowerCase(), atUtc: event.occurredAt,
  })) ?? []), ...legacyMarkers]
    .filter(marker => Number.isFinite(marker.atUtc) && marker.atUtc >= axisFrom && marker.atUtc <= axisTo)
    .filter((marker, index, all) => all.findIndex(other => other.id === marker.id && other.atUtc === marker.atUtc) === index)
    .sort((a, b) => a.atUtc - b.atUtc) : [];
  const currentUtc = positionUtc ?? selectedUtc ?? axisFrom;
  const previousEvent = [...markers].reverse().find(marker => marker.atUtc < currentUtc);
  const nextEvent = markers.find(marker => marker.atUtc > currentUtc);
  const seekEvent = (at: number) => { if (canSeekUtc && onSeekUtc) { setSelectedUtc(at); onSeekUtc(at); } };
  const activateMarker = (marker: (typeof markers)[number]) => {
    onSelectEvent?.(marker.id);
    seekEvent(marker.atUtc);
  };
  const zoomOptions = compact ? [
    { value: 1, label: arabic ? 'كامل' : 'Full' },
    { value: 2, label: '4h', windowMs: 14_400_000 },
    { value: 3, label: '1h', windowMs: 3_600_000 },
    { value: 4, label: '15m', windowMs: 900_000 },
  ] : [1, 2, 4, 8, 16].map(value => ({ value, label: value === 1 ? (arabic ? 'كامل' : 'Full') : `${value}×`, windowMs: undefined }));
  const zoomWindow = zoomOptions.find(option => option.value === zoom)?.windowMs;
  const trackScale = compact ? (zoomWindow ? Math.max(1, span / zoomWindow) : 1) : zoom;
  return (
    <section aria-label={label} dir={arabic ? 'rtl' : 'ltr'} className={compact ? 'min-w-0 space-y-2 px-4 pb-4 pt-2' : 'border-border space-y-3 rounded-xl border p-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={compact ? 'sr-only' : 'text-sm font-semibold'}>{label}</h3>
        <div className="ms-auto flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-900 p-0.5" role="group" aria-label={arabic ? 'تكبير المخطط الزمني' : 'Timeline zoom'}>
          <span className="px-1.5 text-xs text-slate-400">{arabic ? 'التكبير' : 'Zoom'}:</span>
          {zoomOptions.map(option => <Button key={option.value} type="button" size="sm" className={compact ? 'h-5 rounded px-2 font-mono text-[11px]' : undefined} variant={zoom === option.value ? (compact ? 'default' : 'secondary') : 'ghost'} aria-pressed={zoom === option.value} onClick={() => setZoom(option.value)}>{option.label}</Button>)}
        </div>
      </div>
      <p className={compact ? 'sr-only' : 'text-muted-foreground text-xs'}>{arabic
        ? 'يعرض بيانات الملفات المحملة فقط. الفجوات لا تثبت عدم وجود تسجيلات. اختيار ملف لا يبدأ الفيديو.'
        : 'Loaded metadata only. Gaps do not prove footage is absent. Selecting a file does not start video.'}</p>
      {!compact && markers.length > 0 && onSeekUtc ? <div className="flex gap-2" role="group" aria-label={arabic ? 'التنقل بين الأحداث' : 'Event navigation'}>
        <Button type="button" size="sm" variant="outline" disabled={!canSeekUtc || !previousEvent} onClick={() => previousEvent && seekEvent(previousEvent.atUtc)}>{arabic ? 'الحدث السابق' : 'Previous event'}</Button>
        <Button type="button" size="sm" variant="outline" disabled={!canSeekUtc || !nextEvent} onClick={() => nextEvent && seekEvent(nextEvent.atUtc)}>{arabic ? 'الحدث التالي' : 'Next event'}</Button>
      </div> : null}
      <div className={compact ? 'overflow-x-auto rounded-xl border border-slate-800 bg-slate-950' : 'border-border bg-muted/50 overflow-x-auto rounded-lg border'} dir="ltr">
        <div data-testid="recording-timeline-track" className={`relative min-w-full touch-none ${compact ? 'h-14' : 'h-16'}`} style={{ width: `${trackScale * 100}%` }}
          onPointerDown={event => {
            if (!canSeekUtc || !onSeekUtc || event.button !== 0 || (event.target as Element).closest('button')) return;
            const rect = event.currentTarget.getBoundingClientRect(); if (rect.width <= 0) return;
            dragging.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId);
            setSelectedUtc(Math.round(axisFrom + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * span));
          }}
          onPointerMove={event => {
            if (dragging.current !== event.pointerId) return;
            const rect = event.currentTarget.getBoundingClientRect(); if (rect.width <= 0) return;
            setSelectedUtc(Math.round(axisFrom + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * span));
          }}
          onPointerUp={event => {
            if (dragging.current !== event.pointerId) return;
            dragging.current = null;
            const rect = event.currentTarget.getBoundingClientRect(); if (rect.width <= 0 || !canSeekUtc || !onSeekUtc) return;
            const at = Math.round(axisFrom + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * span);
            setSelectedUtc(at); onSeekUtc(at);
          }} onPointerCancel={() => { dragging.current = null; }} onLostPointerCapture={() => { dragging.current = null; }}>
          {Array.from({ length: 8 }, (_, i) => <div aria-hidden="true" key={i} className="text-muted-foreground absolute top-0 h-full overflow-hidden whitespace-nowrap border-s ps-1 pt-1 text-[10px]" style={{ left: `${i * 12.5}%`, width: '12.5%' }}>{tickFormat.format(axisFrom + span * i / 8)}</div>)}
          <span aria-hidden="true" className="absolute inset-y-0 right-0 border-e" />
          {coverage.files.filter(file => file.to >= axisFrom && file.from <= axisTo).map(({ segment: file, from, to }) => {
            const left = Math.max(0, (from - axisFrom) / span);
            const right = Math.min(1, (to - axisFrom) / span);
            return <span aria-hidden="true" key={file.id} className={file.id === segment.id ? 'bg-primary absolute bottom-2 h-5 rounded' : 'bg-primary/40 absolute bottom-2 h-5 rounded'} style={{ left: `${left * 100}%`, width: `${Math.max(0, right - left) * 100}%`, minWidth: 2 }} />;
          })}
          {markers.map(marker => <button type="button" key={`${marker.id}:${marker.atUtc}`} disabled={!onSelectEvent && (!canSeekUtc || !onSeekUtc)}
            aria-label={`${marker.type} · ${format.format(marker.atUtc)}`} title={`${marker.type} · ${format.format(marker.atUtc)}`}
            className="absolute bottom-0 flex h-11 w-11 -translate-x-1/2 items-end justify-center disabled:cursor-not-allowed"
            style={{ left: `${((marker.atUtc - axisFrom) / span) * 100}%` }} onClick={() => activateMarker(marker)}>
            <span aria-hidden="true" className={`h-7 w-1 rounded-sm ${marker.severity === 'critical' || marker.severity === 'high' ? 'bg-red-500' : marker.severity === 'low' ? 'bg-blue-400' : 'bg-amber-400'}`} />
          </button>)}
          {positionUtc !== undefined && positionUtc >= axisFrom && positionUtc <= axisTo ? <span aria-hidden="true" className="bg-foreground pointer-events-none absolute inset-y-0 w-0.5" style={{ left: `${((positionUtc - axisFrom) / span) * 100}%` }} /> : null}
        </div>
      </div>
      {compact && markers.length ? <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-xs text-slate-400">{arabic ? 'أحداث هذا التسجيل' : 'Events in this Recording'}:</span>
        {markers.map(marker => <button type="button" key={`${marker.id}:${marker.atUtc}`} onClick={() => activateMarker(marker)} className={`rounded-lg border px-2.5 py-1 text-xs ${marker.severity === 'critical' ? 'border-rose-500/30 bg-rose-500/15 text-rose-300' : marker.severity === 'high' ? 'border-orange-500/30 bg-orange-500/15 text-orange-300' : 'border-amber-500/30 bg-amber-500/15 text-amber-300'}`}><span className="font-mono font-bold">{tickFormat.format(marker.atUtc)}</span> {marker.type}</button>)}
      </div> : null}
      <div dir="ltr" aria-label={arabic ? 'حدود المخطط الزمني' : 'Timeline bounds'} className={compact ? 'sr-only' : 'flex flex-wrap justify-between gap-2 text-xs text-muted-foreground'}>
        <time dateTime={new Date(axisFrom).toISOString()}>{format.format(axisFrom)}</time>
        <time dateTime={new Date(axisTo).toISOString()}>{format.format(axisTo)}</time>
      </div>
      {!coverage.files.length ? <p className="text-muted-foreground text-xs">{arabic ? 'المخطط الزمني غير متاح لهذا التسجيل.' : 'Timeline unavailable for this recording.'}</p> : null}
      {onSeekUtc && lower !== undefined && upper !== undefined && upper > lower ? <div className={compact ? 'sr-only focus-within:not-sr-only' : 'space-y-2'}>
        <label className="block text-xs">{arabic ? 'وقت الانتقال المحدد' : 'Selected timeline UTC'}
          <input type="range" dir="ltr" className="mt-2 min-h-11 w-full" aria-label={arabic ? 'وقت الانتقال المحدد' : 'Selected timeline UTC'}
            min={lower} max={upper} step={1} value={Math.min(upper, Math.max(lower, selectedUtc ?? lower))}
            aria-valuetext={new Date(Math.min(upper, Math.max(lower, selectedUtc ?? lower))).toISOString()}
            onChange={event => setSelectedUtc(Number(event.target.value))} />
        </label>
        <output className="block text-xs">{new Date(Math.min(upper, Math.max(lower, selectedUtc ?? lower))).toISOString()} UTC</output>
        {positionUtc !== undefined ? <p className="text-xs">{arabic ? 'موضع الوسائط الفعلي' : 'Actual media position'}: <time dateTime={new Date(positionUtc).toISOString()}>{new Date(positionUtc).toISOString()} UTC</time></p> : null}
        <Button type="button" variant="outline" disabled={!canSeekUtc} onClick={() => onSeekUtc(Math.min(upper, Math.max(lower, selectedUtc ?? lower)))}>{arabic ? 'الانتقال إلى الوقت' : 'Seek to time'}</Button>
        {!canSeekUtc ? <p className="text-muted-foreground text-xs">{arabic ? 'شغّل المقطع المحفوظ قبل الانتقال بين الملفات.' : 'Play the saved clip before seeking across files.'}</p> : null}
      </div> : null}
      {!compact ? <ul className="flex gap-3 overflow-x-auto pb-2" aria-label={arabic ? 'التسجيلات المحملة' : 'Loaded recordings'}>
        {coverage.files.map(({ segment: file, from, to }) => <li key={file.id} className="w-44 shrink-0">
          <Button type="button" variant={file.id === segment.id ? 'secondary' : 'outline'}
            disabled={file.id === segment.id} aria-current={file.id === segment.id ? 'true' : undefined}
            className="h-auto min-h-11 w-full flex-col items-start gap-2 whitespace-normal p-2 text-start text-xs"
            onClick={() => onSelect(file)}>
            <TimelineStill file={file} arabic={arabic} />
            <span>{file.label || (arabic ? 'تسجيل' : 'Recording')} · {format.format(from)} — {format.format(to)}</span>
          </Button>
        </li>)}
      </ul> : null}
      {!compact && coverage.gaps.length ? <ul className="text-muted-foreground space-y-1 text-xs" aria-label={arabic ? 'فجوات البيانات المحملة' : 'Loaded metadata gaps'}>
        {coverage.gaps.map(gap => <li key={`${gap.from}:${gap.to}`}>{arabic ? 'فجوة في البيانات المحملة' : 'Gap in loaded metadata'}: {format.format(gap.from)} — {format.format(gap.to)}</li>)}
      </ul> : null}
    </section>
  );
}
