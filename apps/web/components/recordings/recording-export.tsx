'use client';

import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Download } from 'lucide-react';
import { RecordingExportSelectedIntervalSchema, assertRecordingExportInterval } from '@veyviz/contracts/dist/recording-export-interval';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { catalogMedia, catalogSource, type CatalogSegment } from './catalog';

const JobSchema = z.object({
  id: z.string().uuid(), recordingId: z.string().min(1), cameraId: z.string().min(1),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'expired']),
  expiresAt: z.union([z.number().int().nonnegative().max(8.64e15), z.string().datetime({ offset: true }).transform(value => Date.parse(value))])
    .refine(value => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15),
  selectedInterval: RecordingExportSelectedIntervalSchema.optional(),
  output: z.object({ contentType: z.string(), sizeBytes: z.number().finite().positive(), checksumSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(), actualFrameBounds: z.object({ from: z.number().int().nonnegative().max(8.64e15), to: z.number().int().nonnegative().max(8.64e15) }).nullable().optional(), durationMs: z.number().finite().positive().nullable().optional() }).strip().optional(),
}).strip();
export type RecordingExportJob = z.infer<typeof JobSchema>;
export function readRecordingExport(payload: unknown, segment: CatalogSegment, selected?: { from: number; to: number }) {
  const job = JobSchema.parse(payload);
  if (catalogSource(segment).owner !== 'recordings' || job.recordingId !== catalogSource(segment).id || job.cameraId !== segment.cameraId
    || JSON.stringify(job.selectedInterval ?? null) !== JSON.stringify(selected ?? null)) throw new Error('Export source changed');
  if (job.status === 'completed' && selected) {
    const output = job.output;
    if (!output?.checksumSha256 || !output.actualFrameBounds || !output.durationMs || !Number.isFinite(output.actualFrameBounds.from) || !Number.isFinite(output.actualFrameBounds.to)
      || output.actualFrameBounds.from < selected.from || output.actualFrameBounds.to >= selected.to || output.actualFrameBounds.to < output.actualFrameBounds.from) throw new Error('Export frame bounds are not verified');
  }
  return job;
}
export function RecordingExport({ segment, canExport, locale, compact = false }: { segment: CatalogSegment; canExport: boolean; locale: string; compact?: boolean }) {
  const scope = useAuthenticatedScope();
  return <ExportSession key={JSON.stringify([scope, segment.id, segment.catalog?.sourceOwner, segment.catalog?.sourceId, segment.cameraId, segment.start, segment.end, Boolean(segment.catalog?.capture), canExport])} segment={segment} canExport={canExport} locale={locale} scope={scope} compact={compact} />;
}
function ExportSession({ segment, canExport, locale, scope, compact }: { segment: CatalogSegment; canExport: boolean; locale: string; scope: string | null; compact: boolean }) {
  const ar = locale.startsWith('ar'); const source = catalogSource(segment);
  const capture = segment.catalog ? segment.catalog.capture : { from: Date.parse(segment.start), to: Date.parse(segment.end) };
  const [mode, setMode] = useState<'whole' | 'selected'>('whole');
  const [fromSeconds, setFromSeconds] = useState('0');
  const [toSeconds, setToSeconds] = useState(String(capture ? Math.min((capture.to - capture.from) / 1000, 900) : 0));
  const [state, setState] = useState<{ busy: boolean; error: boolean; job: RecordingExportJob | null; selected?: { from: number; to: number } }>({ busy: false, error: false, job: null });
  const [refresh, setRefresh] = useState(0); const [paused, setPaused] = useState(false);
  const creating = useRef(false); const alive = useRef(true); const key = useRef<{ query: string; value: string }>();
  const createController = useRef<AbortController | null>(null);
  const currentSegment = useRef(segment); currentSegment.current = segment;
  const pollBudget = useRef({ key: '', count: 0 });
  useEffect(() => { alive.current = true; return () => { alive.current = false; createController.current?.abort(); }; }, []);
  let selected: { from: number; to: number } | undefined;
  let intervalValid = false;
  if (source.owner === 'recordings' && capture && fromSeconds.trim() && toSeconds.trim()) try {
    const interval = { from: capture.from + Number(fromSeconds) * 1000, to: capture.from + Number(toSeconds) * 1000 };
    assertRecordingExportInterval(interval, capture); selected = interval; intervalValid = true;
  } catch { /* Invalid selection stays editable and cannot be submitted. */ }
  const jobId = state.job?.id;
  const status = state.job?.status;
  useEffect(() => {
    if (!scope || !jobId || !['queued', 'running'].includes(status ?? '')) return;
    const budgetKey = JSON.stringify([jobId, refresh]);
    if (pollBudget.current.key !== budgetKey) pollBudget.current = { key: budgetKey, count: 0 };
    const budget = pollBudget.current;
    if (budget.count >= 60) { setPaused(true); return; }
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    setPaused(false);
    const poll = async () => {
      try {
        budget.count += 1;
        const response = await authenticatedFetch(scope, `/web-api/recordings/exports/${encodeURIComponent(jobId)}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Export status unavailable');
        const job = readRecordingExport(await response.json(), currentSegment.current, state.selected);
        if (job.id !== jobId) throw new Error('Export job changed');
        if (!controller.signal.aborted) {
          setState(value => ({ ...value, job, error: false }));
          if (['queued', 'running'].includes(job.status) && budget.count < 60) timer = setTimeout(() => { void poll(); }, 2000);
          else if (budget.count >= 60) setPaused(true);
        }
      } catch { if (!controller.signal.aborted) { setState(value => ({ ...value, error: true })); setPaused(true); } }
    };
    timer = setTimeout(() => { void poll(); }, 1000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [scope, jobId, status, refresh, state.selected]);
  const create = async () => {
    if (!scope || !canExport || source.owner !== 'recordings' || creating.current || (mode === 'selected' && !intervalValid)) return;
    const interval = mode === 'selected' ? selected : undefined;
    const query = JSON.stringify([source.id, interval]);
    if (key.current?.query !== query || state.job?.status === 'failed' || state.job?.status === 'expired') key.current = { query, value: crypto.randomUUID() };
    const controller = new AbortController(); createController.current = controller; creating.current = true;
    setState({ busy: true, error: false, job: null, selected: interval });
    setPaused(false);
    try {
      const response = await authenticatedFetch(scope, `/web-api/recordings/${encodeURIComponent(source.id)}/exports`, {
        method: 'POST', cache: 'no-store', signal: controller.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: key.current.value, ...(interval ? { selectedInterval: interval } : {}) }),
      });
      if (!response.ok) throw new Error('Export could not be requested');
      const job = readRecordingExport(await response.json(), segment, interval);
      if (!controller.signal.aborted && alive.current) setState({ busy: false, error: false, job, selected: interval });
    } catch { if (!controller.signal.aborted && alive.current) setState({ busy: false, error: true, job: null, selected: interval }); }
    finally { creating.current = false; }
  };
  if (!canExport) return null;
  const complete = state.job?.status === 'completed' && state.job.output?.contentType === 'video/mp4' && state.job.expiresAt > Date.now();
  const statusCopy = { queued: ar ? 'في قائمة الانتظار' : 'Queued', running: ar ? 'قيد المعالجة' : 'Preparing your download…', completed: ar ? 'مكتمل' : compact ? 'Ready to download' : 'Completed', failed: ar ? 'فشل' : 'Failed', expired: ar ? 'منتهي الصلاحية' : 'Expired' };
  return <section className={compact ? 'space-y-2' : 'space-y-3 rounded-xl border p-3 [&_button]:min-h-11'} dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'تصدير التسجيل' : 'Recording export'}>
    {!compact ? <h3 className="text-sm font-semibold">{ar ? 'تصدير التسجيل' : 'Recording export'}</h3> : null}
    {source.owner === 'alerts' ? <>
      <Button asChild variant={compact ? 'default' : 'outline'} className={compact ? 'w-full gap-1.5' : undefined}><a href={catalogMedia(segment).download} download>{compact ? <Download aria-hidden className="h-3.5 w-3.5" /> : null}{ar ? 'تنزيل مقطع التنبيه' : compact ? 'Download Recording MP4' : 'Download Alert clip'}</a></Button>
      {!compact ? <p className="text-muted-foreground text-xs">{ar ? 'تصدير فترة محددة غير متاح لمقاطع التنبيه ذات حدود التقاط غير معروفة.' : 'Selected-interval export is unavailable for Alert clips with unknown capture bounds.'}</p> : null}
    </> : <>
      <div role="group" aria-label={ar ? 'نطاق التصدير' : 'Export range'} className="flex flex-wrap gap-2">
        <Button variant={mode === 'whole' ? 'secondary' : 'outline'} aria-pressed={mode === 'whole'} onClick={() => setMode('whole')}>{ar ? 'التسجيل الكامل' : compact ? 'Full recording' : 'Whole file'}</Button>
        {!compact || (capture && capture.to > capture.from) ? <Button variant={mode === 'selected' ? 'secondary' : 'outline'} aria-pressed={mode === 'selected'} disabled={!capture || capture.to <= capture.from} onClick={() => setMode('selected')}>{ar ? 'فترة محددة' : compact ? 'Time range' : 'Selected interval'}</Button> : null}
      </div>
      {!capture ? (!compact ? <p className="text-xs">{ar ? 'يمكن تنزيل التسجيل بالكامل فقط.' : 'Only the full recording is available to download.'}</p> : null) : mode === 'selected' ? <>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs">{ar ? 'ثوانٍ من بداية الالتقاط' : 'Start seconds from capture start'}<Input aria-label="Export start seconds" type="number" min={0} step="0.001" value={fromSeconds} onChange={event => setFromSeconds(event.target.value)} /></label><label className="text-xs">{ar ? 'ثوانٍ حتى نهاية الاختيار' : 'End seconds from capture start'}<Input aria-label="Export end seconds" type="number" min={0} step="0.001" value={toSeconds} onChange={event => setToSeconds(event.target.value)} /></label></div>
        <p className="text-muted-foreground text-xs">{ar ? 'يمكن اختيار ١٥ دقيقة كحد أقصى.' : 'Choose up to 15 minutes.'}</p>
        {!intervalValid ? <p role="status" className="text-xs">{ar ? 'اختر نطاقاً صالحاً داخل مدة التسجيل.' : 'Enter a start and end within the recording, with the end after the start.'}</p> : selected && !compact ? <p className="text-xs" dir="ltr">{new Date(selected.from).toISOString()} — {new Date(selected.to).toISOString()}</p> : null}
      </> : null}
      <Button onClick={() => { void create(); }} disabled={state.busy || (mode === 'selected' && !intervalValid)}>{state.busy ? (ar ? 'جارٍ تجهيز التنزيل…' : compact ? 'Preparing download…' : 'Requesting export…') : (ar ? 'تجهيز التنزيل' : compact ? 'Prepare download' : 'Request export')}</Button>
      {state.error ? <p role="alert" className="text-sm">{ar ? 'تعذر تأكيد التصدير أو حالته. أعد التحقق؛ لا يتم عرض نجاح افتراضي.' : 'Export or status could not be confirmed. Check again.'}</p> : null}
      {state.job ? <div className="space-y-2 text-sm"><p role="status">{statusCopy[state.job.status]}</p>
        {!compact && state.job.output?.actualFrameBounds ? <p className="text-xs">{ar ? 'حدود الإطارات المفكوكة فعلياً' : 'Actual decoded-frame bounds'}: <span dir="ltr">{new Date(state.job.output.actualFrameBounds.from).toISOString()} — {new Date(state.job.output.actualFrameBounds.to).toISOString()}</span></p> : null}
        {!compact && state.job.output?.durationMs ? <p className="text-xs">{ar ? 'مدة الوسائط الفعلية' : 'Actual media duration'}: {state.job.output.durationMs / 1000} s</p> : null}
        {complete ? <Button asChild className={compact ? 'w-full gap-1.5' : undefined}><a download href={`/web-api/recordings/exports/${encodeURIComponent(state.job.id)}/content`} onClick={event => { if (!state.job || state.job.expiresAt <= Date.now()) { event.preventDefault(); setState(value => ({ ...value, job: value.job ? { ...value.job, status: 'expired' } : null })); } }}>{compact ? <Download aria-hidden className="h-3.5 w-3.5" /> : null}{ar ? 'تنزيل التصدير الخاص' : compact ? 'Download Recording MP4' : 'Download private export'}</a></Button> : null}
        {paused ? <><p className="text-xs">{ar ? 'توقف التحقق التلقائي. قد تستمر المهمة على الخادم.' : 'Automatic status checks stopped. The server job may still be running.'}</p><Button variant="outline" onClick={() => setRefresh(value => value + 1)}>{ar ? 'التحقق من الحالة' : 'Check status'}</Button></> : null}
      </div> : null}
    </>}
  </section>;
}
