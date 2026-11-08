'use client';

import { useMemo } from 'react';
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

export function RecordingTimeline({ segment, loadedSegments, locale, onSelect }: {
  segment: RecordingSegment;
  loadedSegments: RecordingSegment[];
  locale: string;
  onSelect: (segment: RecordingSegment) => void;
}) {
  const arabic = locale.startsWith('ar');
  const coverage = useMemo(() => loadedRecordingCoverage([
    ...loadedSegments.filter(item => item.id !== segment.id), segment,
  ], segment.cameraId), [loadedSegments, segment]);
  const format = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  }), [locale]);
  if (coverage.from === undefined || coverage.to === undefined) return null;
  const span = Math.max(coverage.to - coverage.from, 1);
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
          style={{ left: `${((from - coverage.from!) / span) * 100}%`, width: `${((to - from) / span) * 100}%`, minWidth: 2 }} />)}
      </div>
      <div dir="ltr" aria-label={arabic ? 'حدود المخطط الزمني' : 'Timeline bounds'} className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <time dateTime={new Date(coverage.from).toISOString()}>{format.format(coverage.from)}</time>
        <time dateTime={new Date(coverage.to).toISOString()}>{format.format(coverage.to)}</time>
      </div>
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
