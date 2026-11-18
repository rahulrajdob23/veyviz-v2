'use client';

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CalendarDays, SlidersHorizontal } from 'lucide-react';
import { TimeRangePicker, type TimeRangeValue } from '@/components/atoms/time-range-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

export type DraftRecordingFilters = {
  cameraKey: string;
  floorId: string;
  zoneId: string;
  kind: 'all' | 'continuous' | 'event_clip' | 'unknown';
  label: string;
  range: TimeRangeValue;
};

const defaults: DraftRecordingFilters = {
  cameraKey: 'all', floorId: 'all', zoneId: 'all', kind: 'all', label: '', range: { from: null, to: null },
};

const selectClass = 'h-10 min-w-0 w-full rounded-md border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs font-semibold text-slate-300">{label}{children}</label>;
}

export function RecordingFilterPanel({
  locale, current, activeCount, includeDateShortcut, dateLabel, datePreset, cameras, floorOptions, zoneOptions, onApply,
  floorLabel, zoneLabel, cameraLabel, allFloors, allZones, allCameras,
}: {
  locale: string;
  current: DraftRecordingFilters;
  activeCount: number;
  includeDateShortcut: boolean;
  dateLabel: string;
  datePreset: 'all' | 'today' | 'custom';
  cameras: { id: string; name: string; floorId?: string; zoneId?: string }[];
  floorOptions: [string, string][];
  zoneOptions: { id: string; name: string; floorId?: string }[];
  onApply: (filters: DraftRecordingFilters) => void;
  floorLabel: string;
  zoneLabel: string;
  cameraLabel: string;
  allFloors: string;
  allZones: string;
  allCameras: string;
}) {
  const ar = locale === 'ar';
  const title = ar ? 'عوامل التصفية' : 'Filters';
  const searchText = ar ? 'البحث في هذه الصفحة' : 'Search this page';
  const filterButton = useRef<HTMLButtonElement>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const openedFromDate = useRef(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(current);
  const [custom, setCustom] = useState(false);
  const [anchor, setAnchor] = useState<CSSProperties>();

  const show = (dateShortcut = false) => {
    const rect = (dateShortcut ? dateButton : filterButton).current?.getBoundingClientRect();
    if (rect) {
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - 396));
      const top = Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 380));
      setAnchor({ '--recording-filters-left': `${left}px`, '--recording-filters-top': `${top}px` } as CSSProperties);
    }
    openedFromDate.current = dateShortcut;
    setDraft(current);
    setCustom(datePreset === 'custom');
    setOpen(true);
  };
  const patch = (partial: Partial<DraftRecordingFilters>) => setDraft(value => ({ ...value, ...partial }));
  const floorZones = zoneOptions.filter(zone => draft.floorId === 'all' || zone.floorId === draft.floorId);
  const visibleCameras = cameras.filter(camera => (draft.floorId === 'all' || camera.floorId === draft.floorId)
    && (draft.zoneId === 'all' || camera.zoneId === draft.zoneId));
  const invalidRange = Boolean(draft.range.from && draft.range.to && draft.range.from > draft.range.to);

  return <Sheet open={open} onOpenChange={next => { if (next) show(); else setOpen(false); }}>
    {includeDateShortcut ? <Button ref={dateButton} type="button" variant="outline" size="sm" className="hidden h-8 max-w-52 gap-1.5 sm:inline-flex" onClick={() => show(true)}>
      <CalendarDays aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{dateLabel}</span>
    </Button> : null}
    <SheetTrigger asChild>
      <Button ref={filterButton} type="button" size="sm" variant="outline" className="h-8 shrink-0 gap-1.5">
        <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" />{title}
        {activeCount ? <span className="rounded bg-blue-500/25 px-1.5 text-blue-200">{activeCount}</span> : null}
      </Button>
    </SheetTrigger>
    <SheetContent side="bottom" dir={ar ? 'rtl' : 'ltr'} style={anchor} aria-describedby={undefined}
      overlayClassName="bg-black/45 backdrop-blur-none sm:bg-transparent"
      className="dark max-h-[min(65dvh,34rem)] gap-3 rounded-t-xl border-slate-700 bg-[#111827] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-slate-100 [--primary:221_83%_53%] [--primary-foreground:0_0%_100%] sm:inset-x-auto sm:bottom-auto sm:left-[var(--recording-filters-left,1rem)] sm:top-[var(--recording-filters-top,1rem)] sm:max-h-[calc(100dvh-var(--recording-filters-top,1rem)-0.75rem)] sm:w-96 sm:rounded-xl sm:border"
      onCloseAutoFocus={event => { if (openedFromDate.current && dateButton.current?.isConnected) { event.preventDefault(); dateButton.current.focus(); } }}>
      <SheetTitle className="pe-8 text-base">{title}</SheetTitle>
      <Field label={ar ? 'التاريخ' : 'Date'}>
        <select className={selectClass} value={custom ? 'custom' : draft.range.from ? 'today' : 'all'}
          onChange={event => {
            const choice = event.target.value;
            setCustom(choice === 'custom');
            if (choice === 'today') {
              const from = new Date(); from.setHours(0, 0, 0, 0);
              patch({ range: { from, to: new Date() } });
            } else if (choice === 'all') patch({ range: defaults.range });
          }}>
          <option value="all">{ar ? 'كل التواريخ' : 'All dates'}</option>
          <option value="today">{ar ? 'اليوم' : 'Today'}</option>
          <option value="custom">{ar ? 'نطاق مخصص' : 'Custom range'}</option>
        </select>
      </Field>
      {custom ? <TimeRangePicker value={draft.range} onChange={range => patch({ range })} variant="compact" /> : null}
      {invalidRange ? <p role="alert" className="text-xs text-rose-300">{ar ? 'اختر تاريخ نهاية بعد تاريخ البداية.' : 'Choose an end date after the start date.'}</p> : null}
      <Field label={ar ? 'نوع التسجيل' : 'Recording type'}>
        <select className={selectClass} value={draft.kind} onChange={event => patch({ kind: event.target.value as DraftRecordingFilters['kind'] })}>
          <option value="all">{ar ? 'كل الأنواع' : 'All types'}</option>
          <option value="continuous">{ar ? 'مستمر' : 'Continuous'}</option>
          <option value="event_clip">{ar ? 'مقاطع الأحداث' : 'AI Clips'}</option>
          {current.kind === 'unknown' ? <option value="unknown">{ar ? 'نوع غير معروف' : 'Unknown'}</option> : null}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={floorLabel}>
          <select className={selectClass} value={draft.floorId} onChange={event => patch({ floorId: event.target.value, zoneId: 'all', cameraKey: 'all' })}>
            <option value="all">{allFloors}</option>
            {floorOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label={zoneLabel}>
          <select className={selectClass} value={draft.zoneId} onChange={event => patch({ zoneId: event.target.value, cameraKey: 'all' })}>
            <option value="all">{allZones}</option>
            {floorZones.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
      </div>
      <Field label={cameraLabel}>
        <select className={selectClass} value={draft.cameraKey} onChange={event => {
          const camera = visibleCameras.find(item => item.id === event.target.value);
          patch(camera ? { cameraKey: camera.id, floorId: camera.floorId ?? 'all', zoneId: camera.zoneId ?? 'all' } : { cameraKey: 'all' });
        }}>
          <option value="all">{allCameras}</option>
          {visibleCameras.map(camera => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
        </select>
      </Field>
      {!includeDateShortcut ? <Field label={searchText}><Input className="h-10" value={draft.label} onChange={event => patch({ label: event.target.value })} /></Field> : null}
      <div className="flex justify-end gap-2 border-t border-slate-700 pt-3">
        <Button type="button" size="sm" variant="outline" onClick={() => { setDraft(defaults); setCustom(false); }}>{ar ? 'مسح عوامل التصفية' : 'Clear filters'}</Button>
        <Button type="button" size="sm" disabled={invalidRange} onClick={() => { onApply(draft); setOpen(false); }}>{ar ? 'تطبيق عوامل التصفية' : 'Apply filters'}</Button>
      </div>
    </SheetContent>
  </Sheet>;
}
