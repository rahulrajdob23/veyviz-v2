'use client';

import { useEffect, useMemo, useState } from 'react';
import type { RecordingSegment } from '@veyviz/shared';
import { Button } from '@/components/ui/button';
import type { CatalogSegment } from './catalog';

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

export function RecordingTimeline({ segment, loadedSegments, locale, onSelect, seekFrom, seekTo, positionUtc, canSeekUtc = false, onSeekUtc }: {
  segment: RecordingSegment;
  loadedSegments: RecordingSegment[];
  locale: string;
  onSelect: (segment: RecordingSegment) => void;
  seekFrom?: number;
  seekTo?: number;
  positionUtc?: number;
  canSeekUtc?: boolean;
  onSeekUtc?: (at: number) => void;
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
  useEffect(() => setSelectedUtc(lower), [lower, upper, segment.cameraId]);
  const axisFrom = coverage.from ?? lower, axisTo = coverage.to ?? upper;
  if (axisFrom === undefined || axisTo === undefined) return null;
  const span = Math.max(axisTo - axisFrom, 1);
  const label = arabic ? 'الملفات المحملة' : 'Loaded file timeline';
  return (
    <section aria-label={label} dir={arabic ? 'rtl' : 'ltr'} className="border-border space-y-3 rounded-xl border p-3">
      <h3 className="text-sm font-semibold">{label}</h3>
      <p className="text-muted-foreground text-xs">{arabic
        ? 'يعرض بيانات الملفات المحملة فقط. الفجوات لا تثبت عدم وجود تسجيلات. اختيار ملف لا يبدأ الفيديو.'
        : 'Loaded metadata only. Gaps do not prove footage is absent. Selecting a file does not start video.'}</p>
      <div className="bg-muted relative h-7 overflow-hidden rounded" dir="ltr" aria-hidden="true">
        {coverage.files.map(({ segment: file, from, to }) => <span key={file.id}
          className={file.id === segment.id ? 'bg-primary absolute inset-y-1 rounded' : 'bg-primary/40 absolute inset-y-1 rounded'}
          style={{ left: `${((from - axisFrom) / span) * 100}%`, width: `${((to - from) / span) * 100}%`, minWidth: 2 }} />)}
      </div>
      <div dir="ltr" aria-label={arabic ? 'حدود المخطط الزمني' : 'Timeline bounds'} className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <time dateTime={new Date(axisFrom).toISOString()}>{format.format(axisFrom)}</time>
        <time dateTime={new Date(axisTo).toISOString()}>{format.format(axisTo)}</time>
      </div>
      {!coverage.files.length ? <p className="text-muted-foreground text-xs">{arabic ? 'حدود الملفات المحملة غير معروفة. المحور يوضح نافذة الطلب فقط.' : 'Loaded file bounds are unknown. The axis shows only the requested window.'}</p> : null}
      {onSeekUtc && lower !== undefined && upper !== undefined && upper > lower ? <div className="space-y-2">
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
      <ul className="max-h-48 space-y-2 overflow-auto">
        {coverage.files.map(({ segment: file, from, to }) => <li key={file.id}>
          <Button type="button" variant={file.id === segment.id ? 'secondary' : 'outline'}
            disabled={file.id === segment.id} aria-current={file.id === segment.id ? 'true' : undefined}
            className="h-auto min-h-11 w-full justify-start whitespace-normal py-2 text-start text-xs"
            onClick={() => onSelect(file)}>
            {file.label || (arabic ? 'تسجيل' : 'Recording')} · {format.format(from)} — {format.format(to)}
          </Button>
        </li>)}
      </ul>
      {coverage.gaps.length ? <ul className="text-muted-foreground space-y-1 text-xs" aria-label={arabic ? 'فجوات البيانات المحملة' : 'Loaded metadata gaps'}>
        {coverage.gaps.map(gap => <li key={`${gap.from}:${gap.to}`}>{arabic ? 'فجوة في البيانات المحملة' : 'Gap in loaded metadata'}: {format.format(gap.from)} — {format.format(gap.to)}</li>)}
      </ul> : null}
    </section>
  );
}
