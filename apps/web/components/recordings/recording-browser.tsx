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
    empty: 'No recordings match these filters.', noRecordings: 'No recordings match these filters.',
    recording: 'Recording',
    time: 'Time unavailable', duration: '—', select: 'Open player',
  },
  ar: {
    grouped: 'حسب الكاميرا', grid: 'قائمة مسطحة', layout: 'طريقة عرض التسجيلات',
    search: 'البحث عن كاميرا أو موقع', noMatches: 'لا توجد كاميرات مطابقة.',
    empty: 'لا توجد تسجيلات تطابق عوامل التصفية.', noRecordings: 'لا توجد تسجيلات تطابق عوامل التصفية.',
    recording: 'تسجيل',
    time: 'الوقت غير متاح', duration: '—', select: 'فتح المشغل',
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
    const kind = ai ? (arabic ? 'مقطع حدث' : 'AI Clip') : continuous ? (arabic ? 'مستمر' : 'Continuous') : copy.recording;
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
    return <tr key={segment.id} role="row" className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-t border-slate-800/60 px-3 py-2.5 align-middle hover:bg-blue-600/10 lg:table-row"
      onClick={() => onSelect(segment, 'play')}>
      {flat ? <td role="cell" className="col-start-1 row-start-1 min-w-0 [overflow-wrap:anywhere] lg:px-3 lg:py-2.5">
        <div className="font-bold text-white">{camera.name}</div>
        <div className="text-[11px] text-slate-400">{[camera.siteName, camera.floorName, camera.zoneName].filter(Boolean).join(' › ')}</div>
      </td> : null}
      <td role="cell" className={`lg:px-3 lg:py-2.5 ${flat ? 'col-span-2' : ''}`}><span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${ai ? 'border-rose-500/30 bg-rose-500/20 text-rose-300' : continuous ? 'border-blue-500/30 bg-blue-500/20 text-blue-300' : 'border-slate-600 bg-slate-800 text-slate-300'}`}>{kind}</span></td>
      <td role="cell" className="col-span-2 min-w-0 font-semibold text-white [overflow-wrap:anywhere] lg:px-3 lg:py-2.5">{title}{catalog?.availability === 'unavailable' ? <span className="block font-normal text-slate-400">{arabic ? 'التسجيل غير متاح' : 'Recording unavailable'}</span> : null}</td>
      <td role="cell" className="col-span-2 text-start text-slate-300 lg:px-3 lg:py-2.5" dir="ltr">{validRange ? <>
        <time dateTime={segment.start}>{dateFormat.format(start)} · {timeFormat.format(start)}</time>{' – '}
        <time dateTime={segment.end}>{dateFormat.format(start) === dateFormat.format(end) ? '' : `${dateFormat.format(end)} · `}{timeFormat.format(end)}</time>
      </> : copy.time}</td>
      <td role="cell" className={`col-span-2 lg:px-3 lg:py-2.5 ${occurrence ? '' : 'hidden lg:table-cell'}`}>{occurrence ? <button type="button"
        onClick={event => { event.stopPropagation(); onSelect(segment); }}
        className={`inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 rounded border px-2 py-0.5 text-start text-[10px] font-medium hover:opacity-90 ${eventColor}`}>
        <time dateTime={new Date(occurrence.occurredAt).toISOString()} className="font-mono">{timeFormat.format(occurrence.occurredAt)}</time>
        <span className="min-w-0 [overflow-wrap:anywhere]">{occurrence.typeLabel || occurrence.typeKey}</span>
      </button> : <span className="text-slate-400">—</span>}</td>
      {!flat ? <td role="cell" className="text-slate-400 lg:px-3 lg:py-2.5" dir="ltr">{duration}</td> : null}
      <td role="cell" className="col-start-2 row-start-1 text-end lg:px-3 lg:py-2.5">
        <div className="inline-flex flex-wrap justify-end gap-1.5">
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
    : ['Type', 'Recording', 'Date & time', 'Alert', 'Duration', ''];
  const flatColumns = arabic ? ['الكاميرا والموقع', 'النوع', 'التسجيل', 'التاريخ والوقت', 'الأحداث المكتشفة', 'الإجراءات']
    : ['Camera', 'Type', 'Recording', 'Date & time', 'Alert', ''];
  const renderTable = (rows: RecordingSegment[], columns: string[]) => (
    <table role="table" className="block w-full border-collapse text-start text-xs lg:table">
      <thead role="rowgroup" className="sr-only text-[11px] uppercase text-slate-400 lg:not-sr-only lg:table-header-group"><tr role="row">{columns.map((label, index) => (
        <th key={index} role="columnheader" scope="col" className={`px-3 py-2 font-medium ${index === columns.length - 1 ? 'text-end' : 'text-start'}`}>{label}</th>
      ))}</tr></thead>
      <tbody role="rowgroup" className="block lg:table-row-group">{rows.map(renderRow)}</tbody>
    </table>
  );

  return (
    <div className="w-full min-w-0 space-y-2.5 p-3 sm:px-5" dir={arabic ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {showSearch ? <div className="relative w-full sm:max-w-sm">
          <Search aria-hidden="true" className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2" />
          <Input type="search" aria-label={copy.search} placeholder={copy.search} value={search}
            onChange={event => setSearch(event.target.value)} className="min-h-11 ps-9" />
        </div> : null}
        <h2 className="text-base font-bold text-white">{arabic ? 'التسجيلات المطابقة' : 'Matching recordings'} <span className="font-normal text-slate-400">({visibleSegments.length})</span></h2>
        <div role="group" aria-label={copy.layout} className="flex flex-wrap rounded-lg border border-slate-800 bg-slate-900 p-0.5">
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
          visibleSegments.length ? <div className="rounded-xl border border-slate-800 bg-[#0f172a]">{renderTable(visibleSegments, flatColumns)}</div>
            : <p role="status" className="text-muted-foreground py-8 text-center text-sm">{copy.noRecordings}</p>
        ) : <div className="space-y-3">
          {matchedCameras.length ? <div className="divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a]">
            {matchedCameras.map((camera, index) => {
              const rows = grouped.get(camera.segmentCameraId)!;
              const first = rows[0];
              const isExpanded = expandedCameras === null ? index === 0 : expandedCameras.has(camera.id);
              const continuousCount = rows.filter(segment => (segment as CatalogSegment).catalog?.kind === 'continuous').length;
              const clipCount = rows.filter(segment => (segment as CatalogSegment).catalog?.kind === 'event_clip').length;
              return <section key={camera.id} aria-label={camera.name}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-[#111827] px-3 py-1.5">
                  <button type="button" aria-expanded={isExpanded} onClick={() => { setExpandedCameras(previous => {
                    const next = new Set(previous ?? [matchedCameras[0].id]);
                    if (next.has(camera.id)) next.delete(camera.id); else next.add(camera.id);
                    return next;
                  }); }} className="flex min-w-0 flex-[1_1_13rem] items-center gap-2 rounded-md px-1 py-1.5 text-start hover:bg-slate-900">
                    <span className="shrink-0 rounded bg-slate-800 p-1 text-slate-300">
                      <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${isExpanded ? '' : '-rotate-90 rtl:rotate-90'}`} />
                    </span>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <span className="text-sm font-bold text-white">{camera.name}</span>
                      <span className="mt-0.5 block text-xs text-slate-400">{[camera.siteName, camera.floorName, camera.zoneName].filter(Boolean).join(' › ')}</span>
                    </span>
                  </button>
                <div className="flex flex-wrap items-center gap-1.5">
                  {continuousCount > 0 ? <span className="rounded-md border border-blue-500/30 bg-blue-500/15 px-2.5 py-1 text-xs font-semibold text-blue-300">{continuousCount} {arabic ? 'مستمر' : 'Continuous'}</span> : null}
                  {clipCount > 0 ? <span className="rounded-md border border-rose-500/30 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300">{clipCount} {arabic ? 'مقاطع أحداث' : 'AI Clips'}</span> : null}
                  {liveButton(camera.segmentCameraId)}
                  <Button type="button" size="sm" className="h-6 gap-1.5 rounded-lg bg-blue-600 px-3 font-semibold text-white hover:bg-blue-500"
                    aria-label={`${copy.select}: ${camera.name} · ${first.label?.trim() || copy.recording}`} onClick={() => onSelect(first)}>
                    <Play aria-hidden="true" className="h-3 w-3" />{arabic ? 'فتح المشغل' : 'Open Player'}
                  </Button>
                </div>
                </div>
                {isExpanded ? <div className="border-t border-slate-800/80 bg-slate-950/80 lg:px-2">{renderTable(rows, groupColumns)}</div> : null}
              </section>;
            })}
          </div> : null}
          {emptyCameras.length ? <details open={showEmptyCameras} className="rounded-lg border border-slate-800"><summary onClick={event => { event.preventDefault(); setShowEmptyCameras(value => !value); }} className="cursor-pointer px-3 py-2 text-xs text-slate-400">{arabic ? 'كاميرات بلا نتائج' : 'Cameras with no matches'} ({emptyCameras.length})</summary>{showEmptyCameras ? <div className="space-y-1 px-3 pb-3">{emptyCameras.map(camera => <section key={camera.id} aria-label={camera.name} className="text-xs text-slate-400"><strong>{camera.name}</strong> · {copy.empty}</section>)}</div> : null}</details> : null}
        </div>}
    </div>
  );
}
