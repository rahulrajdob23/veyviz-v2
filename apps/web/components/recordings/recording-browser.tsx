'use client';

import { useEffect, useMemo, useState } from 'react';
import type { RecordingSegment } from '@veyviz/shared';
import { Camera, Film, LayoutGrid, Rows3, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { catalogMedia, type CatalogSegment } from './catalog';

export type RecordingBrowserCamera = {
  id: string;
  segmentCameraId: string;
  name: string;
  siteName: string;
  floorName?: string;
  zoneName?: string;
  status?: string;
};

export type RecordingBrowserProps = {
  cameras: RecordingBrowserCamera[];
  segments: RecordingSegment[];
  onSelect: (segment: RecordingSegment) => void;
  locale: string;
};

const COPY = {
  en: {
    grouped: 'By camera', grid: 'Grid', layout: 'Recording layout',
    search: 'Search cameras or locations', noMatches: 'No matching cameras.',
    empty: 'No loaded recordings for this camera.', noRecordings: 'No loaded recordings.',
    thumbnail: 'Thumbnail unavailable', recording: 'Recording', kind: 'Kind unavailable',
    time: 'Time unavailable', duration: 'Duration unavailable', select: 'View recording details',
    stills: 'Select a recording to view details. Video starts only when you press Play.',
  },
  ar: {
    grouped: 'حسب الكاميرا', grid: 'شبكة', layout: 'طريقة عرض التسجيلات',
    search: 'البحث عن كاميرا أو موقع', noMatches: 'لا توجد كاميرات مطابقة.',
    empty: 'لا توجد تسجيلات محملة لهذه الكاميرا.', noRecordings: 'لا توجد تسجيلات محملة.',
    thumbnail: 'الصورة المصغرة غير متاحة', recording: 'تسجيل', kind: 'النوع غير متاح',
    time: 'الوقت غير متاح', duration: 'المدة غير متاحة', select: 'عرض تفاصيل التسجيل',
    stills: 'اختر تسجيلاً لعرض التفاصيل. يبدأ الفيديو فقط عند الضغط على تشغيل.',
  },
};

function Thumbnail({ recordingId, url, unavailable }: { recordingId: string; url: string | null; unavailable: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [recordingId]);
  return (
    <div className="bg-muted relative flex aspect-video items-center justify-center overflow-hidden">
      {failed || !url ? (
        <span className="text-muted-foreground flex flex-col items-center gap-2 p-4 text-center text-xs">
          <Film aria-hidden="true" className="h-6 w-6" />{unavailable}
        </span>
      ) : (
        // The thumbnail endpoint serves existing stills only; selection does not open media.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" loading="lazy"
          className="h-full w-full object-cover" onError={() => setFailed(true)} />
      )}
    </div>
  );
}

export function RecordingBrowser({ cameras, segments, onSelect, locale }: RecordingBrowserProps) {
  const [layout, setLayout] = useState<'grouped' | 'grid'>('grouped');
  const [search, setSearch] = useState('');
  const copy = locale.startsWith('ar') ? COPY.ar : COPY.en;
  const visibleCameras = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(locale);
    return cameras.filter(camera => !query || [camera.name, camera.siteName, camera.floorName, camera.zoneName]
      .filter(Boolean).join(' ').toLocaleLowerCase(locale).includes(query));
  }, [cameras, search, locale]);
  const cameraById = useMemo(() => new Map(visibleCameras.map(camera => [camera.segmentCameraId, camera])), [visibleCameras]);
  const visibleSegments = useMemo(() => segments.filter(segment => cameraById.has(segment.cameraId)), [segments, cameraById]);
  const grouped = useMemo(() => {
    const groups = new Map<string, RecordingSegment[]>();
    for (const segment of visibleSegments) {
      const group = groups.get(segment.cameraId) ?? [];
      group.push(segment);
      groups.set(segment.cameraId, group);
    }
    return groups;
  }, [visibleSegments]);
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }), [locale]);

  const renderCard = (segment: RecordingSegment) => {
    const catalog = (segment as CatalogSegment).catalog;
    const camera = cameraById.get(segment.cameraId)!;
    const start = new Date(segment.start).getTime();
    const end = new Date(segment.end).getTime();
    const validRange = (!catalog || catalog.capture !== null) && Number.isFinite(start) && Number.isFinite(end) && end >= start;
    const seconds = validRange ? Math.floor((end - start) / 1000) : 0;
    const duration = validRange ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : copy.duration;
    const title = segment.label?.trim() || copy.recording;
    return (
      <button key={segment.id} type="button" onClick={() => onSelect(segment)}
        aria-label={`${copy.select}: ${camera.name} · ${title}`}
        className="border-border bg-card hover:border-primary/60 focus-visible:ring-ring group min-w-0 overflow-hidden rounded-xl border text-start shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2">
        <Thumbnail recordingId={segment.id} url={catalogMedia(segment).thumbnail} unavailable={copy.thumbnail} />
        <div className="space-y-2 p-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-foreground group-hover:text-primary break-words text-sm font-semibold">{title}</h3>
            <span className="text-muted-foreground shrink-0 font-mono text-xs" dir="ltr">{duration}</span>
          </div>
          {layout === 'grid' && <p className="text-foreground truncate text-xs font-medium">{camera.name}</p>}
          <p className="text-muted-foreground text-xs">
            {validRange ? <time dateTime={segment.start}>{dateFormat.format(start)}</time> : copy.time}
            {' — '}
            {validRange ? <time dateTime={segment.end}>{dateFormat.format(end)}</time> : copy.time}
          </p>
          <p className="text-muted-foreground text-xs">{[camera.siteName, camera.floorName, camera.zoneName].filter(Boolean).join(' · ')}</p>
          <span className="border-border text-muted-foreground inline-flex rounded border px-1.5 py-0.5 text-[11px]">{catalog?.kind === 'event_clip' ? (locale.startsWith('ar') ? 'مقطع حدث' : 'Event clip') : copy.kind}</span>
          {catalog ? <p className="text-muted-foreground text-xs">{catalog.availability === 'unavailable' ? (locale.startsWith('ar') ? 'الوسائط غير متاحة' : 'Media unavailable') : (locale.startsWith('ar') ? 'توفر الملف غير متحقق' : 'File availability unverified')}</p> : null}
          {catalog?.occurrence ? <p className="text-muted-foreground text-xs">{locale.startsWith('ar') ? 'وقت الحدث' : 'Event time'}: <time dateTime={new Date(catalog.occurrence.occurredAt).toISOString()}>{dateFormat.format(catalog.occurrence.occurredAt)}</time></p> : null}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-5 p-4 sm:p-6 [&_button]:min-h-11" dir={locale.startsWith('ar') ? 'rtl' : 'ltr'}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search aria-hidden="true" className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2" />
          <Input type="search" aria-label={copy.search} placeholder={copy.search} value={search}
            onChange={event => setSearch(event.target.value)} className="min-h-11 ps-9" />
        </div>
        <div role="group" aria-label={copy.layout} className="border-border flex shrink-0 self-start rounded-lg border p-1">
          <Button type="button" size="sm" variant={layout === 'grouped' ? 'secondary' : 'ghost'}
            aria-pressed={layout === 'grouped'} onClick={() => setLayout('grouped')} className="gap-2">
            <Rows3 aria-hidden="true" className="h-4 w-4" />{copy.grouped}
          </Button>
          <Button type="button" size="sm" variant={layout === 'grid' ? 'secondary' : 'ghost'}
            aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')} className="gap-2">
            <LayoutGrid aria-hidden="true" className="h-4 w-4" />{copy.grid}
          </Button>
        </div>
      </div>
      <p className="text-muted-foreground text-xs">{copy.stills}</p>
      {visibleCameras.length === 0 ? <p role="status" className="text-muted-foreground py-8 text-center text-sm">{copy.noMatches}</p>
        : layout === 'grid' ? (
          visibleSegments.length ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{visibleSegments.map(renderCard)}</div>
            : <p role="status" className="text-muted-foreground py-8 text-center text-sm">{copy.noRecordings}</p>
        ) : visibleCameras.map(camera => (
          <section key={camera.id} aria-label={camera.name} className="border-border bg-card overflow-hidden rounded-xl border">
            <header className="border-border bg-muted/30 flex items-center gap-3 border-b px-4 py-3">
              <span className="bg-primary/10 text-primary rounded-lg p-2"><Camera aria-hidden="true" className="h-5 w-5" /></span>
              <div className="min-w-0">
                <h2 className="break-words text-sm font-semibold">{camera.name}</h2>
                <p className="text-muted-foreground text-xs">{[camera.siteName, camera.floorName, camera.zoneName].filter(Boolean).join(' · ')}</p>
              </div>
            </header>
            {grouped.get(camera.segmentCameraId)?.length ? (
              <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{grouped.get(camera.segmentCameraId)!.map(renderCard)}</div>
            ) : <p className="text-muted-foreground px-4 py-6 text-sm">{copy.empty}</p>}
          </section>
        ))}
    </div>
  );
}
