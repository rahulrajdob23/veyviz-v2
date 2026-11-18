'use client';

import { useMemo, useState } from 'react';
import type { RecordingSegment } from '@veyviz/shared';
import { ChevronDown, Play, Radio, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type CatalogSegment } from './catalog';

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
  onSelect: (segment: RecordingSegment, intent?: 'play') => void;
  locale: string;
  showSearch?: boolean;
  canOpenLive?: (cameraId: string) => boolean;
  onOpenLive?: (cameraId: string) => void;
};

const COPY = {
  en: {
    grouped: 'Grouped by Camera', grid: 'Flat List', layout: 'Recording layout',
    search: 'Search cameras or locations', noMatches: 'No matching cameras.',
    empty: 'No loaded recordings for this camera.', noRecordings: 'No loaded recordings.',
    recording: 'Recording', kind: 'Kind unavailable',
    time: 'Time unavailable', duration: 'Duration unavailable', select: 'View recording details',
    stills: 'Select a recording to view details. Video starts only when you press Play.',
  },
  ar: {
    grouped: 'حسب الكاميرا', grid: 'قائمة مسطحة', layout: 'طريقة عرض التسجيلات',
    search: 'البحث عن كاميرا أو موقع', noMatches: 'لا توجد كاميرات مطابقة.',
    empty: 'لا توجد تسجيلات محملة لهذه الكاميرا.', noRecordings: 'لا توجد تسجيلات محملة.',
    recording: 'تسجيل', kind: 'النوع غير متاح',
    time: 'الوقت غير متاح', duration: 'المدة غير متاحة', select: 'عرض تفاصيل التسجيل',
    stills: 'اختر تسجيلاً لعرض التفاصيل. يبدأ الفيديو فقط عند الضغط على تشغيل.',
  },
};

export function RecordingBrowser({ cameras, segments, onSelect, locale, showSearch = true, canOpenLive, onOpenLive }: RecordingBrowserProps) {
  const [layout, setLayout] = useState<'grouped' | 'grid'>('grouped');
  const [search, setSearch] = useState('');
  const [expandedCameras, setExpandedCameras] = useState<Set<string> | null>(null);
  const [showEmptyCameras, setShowEmptyCameras] = useState(false);
  const arabic = locale.startsWith('ar');
  const copy = arabic ? COPY.ar : COPY.en;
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
  const matchedCameras = useMemo(() => visibleCameras.filter(camera => grouped.has(camera.segmentCameraId)), [visibleCameras, grouped]);
  const emptyCameras = useMemo(() => visibleCameras.filter(camera => !grouped.has(camera.segmentCameraId)), [visibleCameras, grouped]);
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit',
  }), [locale]);
  const timeFormat = useMemo(() => new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }), [locale]);

  const liveButton = (cameraId: string) => onOpenLive && canOpenLive?.(cameraId) ? (
    <Button type="button" size="sm" variant="outline" className="h-6 gap-1 rounded-md border-rose-500/40 bg-rose-600/20 px-2.5 text-xs text-rose-300 hover:bg-rose-600 hover:text-white"
      onClick={event => { event.stopPropagation(); onOpenLive(cameraId); }}>
      <Radio aria-hidden="true" className="h-3 w-3" />{arabic ? 'مباشر' : 'Live'}
    </Button>
  ) : null;

  const renderRow = (segment: RecordingSegment) => {
    const catalog = (segment as CatalogSegment).catalog;
    const camera = cameraById.get(segment.cameraId)!;
    const start = Date.parse(segment.start), end = Date.parse(segment.end);
    const validRange = (!catalog || catalog.capture !== null) && Number.isFinite(start) && Number.isFinite(end) && end >= start;
    const seconds = validRange ? Math.floor((end - start) / 1000) : 0;
    const duration = validRange ? [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
      .slice(seconds >= 3600 ? 0 : 1)
      .map(part => String(part).padStart(2, '0'))
      .join(':') : copy.duration;
    const ai = catalog?.kind === 'event_clip', continuous = catalog?.kind === 'continuous';
    const kind = ai ? (arabic ? 'مقطع حدث' : 'AI Clip') : continuous ? (arabic ? 'مستمر' : 'Continuous') : copy.kind;
    const label = segment.label?.trim();
    const sourceName = continuous ? (arabic ? 'بث مستمر' : 'Continuous Stream') : ai ? (arabic ? 'مقطع حدث' : 'AI Event Clip') : copy.recording;
    const title = ai && label ? `${sourceName} · ${label}` : label || sourceName;
    const occurrence = catalog?.occurrence?.cameraId === segment.cameraId ? catalog.occurrence : null;
    const severity = occurrence?.severity.toLowerCase();
    const eventColor = severity === 'critical' ? 'border-rose-500/30 bg-rose-500/15 text-rose-300'
      : severity === 'high' ? 'border-orange-500/30 bg-orange-500/15 text-orange-300'
      : severity === 'medium' ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
      : 'border-slate-700 bg-slate-800 text-slate-200';
    const flat = layout === 'grid';
    return <tr key={segment.id} className="cursor-pointer border-t border-slate-800/60 align-middle hover:bg-blue-600/10"
      onClick={() => onSelect(segment, 'play')}>
      {flat ? <td className="px-4 py-3">
        <div className="font-bold text-white">{camera.name} <span className="font-mono text-[11px] text-blue-400">({camera.segmentCameraId})</span></div>
        <div className="text-[11px] text-slate-400">{[camera.siteName, camera.floorName, camera.zoneName].filter(Boolean).join(' › ')}</div>
      </td> : null}
      <td className="whitespace-nowrap px-3 py-2.5"><span className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${ai ? 'border-rose-500/30 bg-rose-500/20 text-rose-300' : continuous ? 'border-blue-500/30 bg-blue-500/20 text-blue-300' : 'border-slate-600 bg-slate-800 text-slate-300'}`}>{kind}</span></td>
      <td className="min-w-40 px-3 py-2.5 font-semibold text-white">{title}{catalog?.availability === 'unavailable' ? <span className="block font-normal text-slate-400">{arabic ? 'الوسائط غير متاحة' : 'Media unavailable'}</span> : null}</td>
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-300" dir="ltr">{validRange ? <>
        <time dateTime={segment.start}>{dateFormat.format(start)} · {timeFormat.format(start)}</time>{' – '}
        <time dateTime={segment.end}>{dateFormat.format(start) === dateFormat.format(end) ? '' : `${dateFormat.format(end)} · `}{timeFormat.format(end)}</time>
      </> : copy.time}</td>
      <td className="px-3 py-2.5">{occurrence ? <button type="button"
        onClick={event => { event.stopPropagation(); onSelect(segment); }}
        className={`inline-flex flex-wrap items-center gap-1 rounded border px-2 py-0.5 text-start text-[10px] font-medium hover:opacity-90 ${eventColor}`}>
        <time dateTime={new Date(occurrence.occurredAt).toISOString()} className="font-mono">{timeFormat.format(occurrence.occurredAt)}</time>
        <span>{occurrence.typeLabel || occurrence.typeKey}</span>
      </button> : <span className="text-slate-400">—</span>}</td>
      {!flat ? <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-400" dir="ltr">{duration}</td> : null}
      <td className="whitespace-nowrap px-3 py-2.5 text-end">
        <div className="inline-flex gap-2">
          {flat ? liveButton(camera.segmentCameraId) : null}
          <Button type="button" size="sm" className="h-6 gap-1 rounded-md bg-blue-600 px-3 font-semibold text-white hover:bg-blue-500"
            aria-label={`${arabic ? 'تشغيل التسجيل' : 'Play recording'}: ${camera.name} · ${label || sourceName}`}
            onClick={event => { event.stopPropagation(); onSelect(segment, 'play'); }}>
            <Play aria-hidden="true" className="h-3 w-3" />{arabic ? 'تشغيل' : 'Play'}
          </Button>
        </div>
      </td>
    </tr>;
  };

  const groupColumns = arabic ? ['النوع', 'عنوان التسجيل', 'الفترة الزمنية', 'الأحداث داخل التسجيل', 'المدة / الحجم', 'الإجراء']
    : ['Type', 'Recording Title', 'Date & Time Window', 'AI Events Inside Recording', 'Duration / Size', 'Action'];
  const flatColumns = arabic ? ['الكاميرا والموقع', 'النوع', 'التسجيل', 'التاريخ والوقت', 'الأحداث المكتشفة', 'الإجراءات']
    : ['Camera & Location', 'Type', 'Recording', 'Date & Time', 'Detected AI Events', 'Actions'];
  const renderTable = (rows: RecordingSegment[], columns: string[]) => (
    <table className="w-full min-w-[850px] border-collapse text-start text-xs">
      <thead className="text-[11px] uppercase text-slate-400"><tr>{columns.map((label, index) => (
        <th key={label} scope="col" className={`px-3 py-2 font-medium ${index === columns.length - 1 ? 'text-end' : 'text-start'}`}>{label}</th>
      ))}</tr></thead>
      <tbody>{rows.map(renderRow)}</tbody>
    </table>
  );

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-4 p-4 sm:p-5" dir={arabic ? 'rtl' : 'ltr'}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {showSearch ? <div className="relative w-full sm:max-w-sm">
          <Search aria-hidden="true" className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2" />
          <Input type="search" aria-label={copy.search} placeholder={copy.search} value={search}
            onChange={event => setSearch(event.target.value)} className="min-h-11 ps-9" />
        </div> : null}
        <div className="min-w-0"><h2 className="text-base font-bold text-white">{arabic ? 'التسجيلات المطابقة' : 'Matching Recordings'} ({visibleSegments.length}{arabic ? '' : ` recordings across ${grouped.size} cameras`})</h2>
          <p className="text-xs text-slate-400">{arabic ? copy.stills : <>Click any camera row to expand its Continuous Streams and AI Event Clips, or click <strong className="text-slate-200">Play</strong> to open the Video Player.</>}</p>
        </div>
        <div role="group" aria-label={copy.layout} className="ms-auto flex shrink-0 self-start rounded-lg border border-slate-800 bg-slate-900 p-0.5">
          <Button type="button" size="sm" variant="ghost" aria-pressed={layout === 'grouped'} onClick={() => setLayout('grouped')}
            className={`h-6 rounded-md px-3 text-xs font-semibold ${layout === 'grouped' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}>
            {copy.grouped} ({grouped.size})
          </Button>
          <Button type="button" size="sm" variant="ghost" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}
            className={`h-6 rounded-md px-3 text-xs font-semibold ${layout === 'grid' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}>
            {copy.grid} ({visibleSegments.length})
          </Button>
        </div>
      </div>
      {visibleCameras.length === 0 ? <p role="status" className="text-muted-foreground py-8 text-center text-sm">{copy.noMatches}</p>
        : layout === 'grid' ? (
          visibleSegments.length ? <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0f172a]">{renderTable(visibleSegments, flatColumns)}</div>
            : <p role="status" className="text-muted-foreground py-8 text-center text-sm">{copy.noRecordings}</p>
        ) : <div className="space-y-3">
          {matchedCameras.length ? <div className="divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a]">
            {matchedCameras.map((camera, index) => {
              const rows = grouped.get(camera.segmentCameraId)!;
              const first = rows[0];
              const isExpanded = expandedCameras === null ? index === 0 : expandedCameras.has(camera.id);
              const continuousCount = rows.filter(segment => (segment as CatalogSegment).catalog?.kind === 'continuous').length;
              const clipCount = rows.filter(segment => (segment as CatalogSegment).catalog?.kind === 'event_clip').length;
              return <section key={camera.id} aria-label={camera.name} className="relative">
                <details open={isExpanded}>
                  <summary onClick={event => { event.preventDefault(); setExpandedCameras(previous => {
                    const next = new Set(previous ?? [matchedCameras[0].id]);
                    if (next.has(camera.id)) next.delete(camera.id); else next.add(camera.id);
                    return next;
                  }); }} className="flex cursor-pointer list-none items-center gap-3 bg-[#111827] px-4 py-3 hover:bg-slate-900 lg:pe-[26rem] [&::-webkit-details-marker]:hidden">
                    <span className="shrink-0 rounded bg-slate-800 p-1 text-slate-300">
                      <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${isExpanded ? '' : '-rotate-90 rtl:rotate-90'}`} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">{camera.name} <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-normal text-blue-300">{camera.segmentCameraId}</span></span>
                      <span className="mt-0.5 block text-xs text-slate-400">{[camera.siteName, camera.floorName, camera.zoneName].filter(Boolean).join(' › ')}</span>
                    </span>
                  </summary>
                  {isExpanded ? <div className="overflow-x-auto border-t border-slate-800/80 bg-slate-950/80 px-6 py-3">{renderTable(rows, groupColumns)}</div> : null}
                </details>
                <div className="flex flex-wrap items-center gap-2.5 bg-[#111827] px-4 pb-3 lg:absolute lg:end-4 lg:top-3 lg:bg-transparent lg:p-0">
                  <span className="rounded-md border border-blue-500/30 bg-blue-500/15 px-2.5 py-1 text-xs font-semibold text-blue-300">{continuousCount} {arabic ? 'مستمر' : 'Continuous'}</span>
                  <span className="rounded-md border border-rose-500/30 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300">{clipCount} {arabic ? 'مقاطع أحداث' : 'AI Clips'}</span>
                  {liveButton(camera.segmentCameraId)}
                  <Button type="button" size="sm" className="h-6 gap-1.5 rounded-lg bg-blue-600 px-3 font-semibold text-white hover:bg-blue-500"
                    aria-label={`${copy.select}: ${camera.name} · ${first.label?.trim() || copy.recording}`} onClick={() => onSelect(first)}>
                    <Play aria-hidden="true" className="h-3 w-3" />{arabic ? 'فتح المشغل' : 'Open Player'}
                  </Button>
                </div>
              </section>;
            })}
          </div> : null}
          {emptyCameras.length ? <details open={showEmptyCameras} className="rounded-lg border border-slate-800"><summary onClick={event => { event.preventDefault(); setShowEmptyCameras(value => !value); }} className="cursor-pointer px-4 py-3 text-xs text-slate-400">{arabic ? 'كاميرات بلا تسجيلات محملة' : 'Cameras without loaded recordings'} ({emptyCameras.length})</summary>{showEmptyCameras ? <div className="space-y-1 px-4 pb-4">{emptyCameras.map(camera => <section key={camera.id} aria-label={camera.name} className="text-xs text-slate-400"><strong>{camera.name}</strong> · {copy.empty}</section>)}</div> : null}</details> : null}
        </div>}
    </div>
  );
}
