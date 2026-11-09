'use client';

import { useEffect, useState } from 'react';
import { CatalogCoverageResponseSchema, type CatalogCoverageResponse } from '@veyviz/contracts/dist/recording-catalog';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { Button } from '@/components/ui/button';

export function knownRecordingGaps(coverage: CatalogCoverageResponse, cameraId: string) {
  const { meta } = coverage;
  if (!meta.sources.recordings.authorized || meta.sources.recordings.unknownBounds > 0 || meta.dataThrough === null) return [];
  const through = meta.complete ? meta.window.to : Math.min(meta.dataThrough, meta.window.to);
  let next = meta.window.from;
  const gaps: Array<{ from: number; to: number }> = [];
  for (const interval of coverage.data.filter(item => item.cameraId === cameraId).sort((a, b) => a.from - b.from)) {
    if (interval.from > through) break;
    if (interval.from > next) gaps.push({ from: next, to: Math.min(interval.from, through) });
    next = Math.max(next, Math.min(interval.to, through));
  }
  if (next < through) gaps.push({ from: next, to: through });
  return gaps;
}

export function RecordingWindowCoverage({ cameraId, from, to, locale }: { cameraId: string; from?: number; to?: number; locale: string }) {
  const scope = useAuthenticatedScope();
  const ar = locale.startsWith('ar');
  const eligible = from !== undefined && to !== undefined && from <= to && to - from <= 31 * 86_400_000;
  const key = JSON.stringify([scope, cameraId, from, to]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; data: CatalogCoverageResponse | null; error: boolean }>({ key: '', data: null, error: false });
  useEffect(() => {
    if (!eligible || !scope) return;
    const controller = new AbortController();
    setState({ key, data: null, error: false });
    const query = new URLSearchParams({ cameraId, from: String(from), to: String(to) });
    void authenticatedFetch(scope, `/web-api/recording-catalog/coverage?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Coverage unavailable');
        const data = CatalogCoverageResponseSchema.parse(await response.json());
        if (data.meta.window.from !== from || data.meta.window.to !== to) throw new Error('Coverage window mismatch');
        if (!controller.signal.aborted) setState({ key, data, error: false });
      }).catch(() => { if (!controller.signal.aborted) setState({ key, data: null, error: true }); });
    return () => controller.abort();
  }, [scope, key, cameraId, from, to, eligible, attempt]);
  const data = state.key === key ? state.data : null;
  const format = (at: number) => new Date(at).toLocaleString(locale);
  return <section className="space-y-2 rounded-xl border p-3" aria-label={ar ? 'تغطية الفترة' : 'Window coverage'}>
    <h3 className="text-sm font-medium">{ar ? 'تغطية الفترة' : 'Window coverage'}</h3>
    <p className="text-muted-foreground text-xs">{ar ? 'بيانات التقاط التسجيلات فقط، وليست تحققاً من توفر الوسائط. حدود التقاط مقاطع الأحداث غير معروفة.' : 'Recording capture metadata only; media availability is unverified. Event clip capture bounds are unknown.'}</p>
    {!eligible ? <p className="text-xs">{ar ? 'اختر فترة لا تتجاوز ٣١ يوماً لطلب تغطيتها.' : 'Choose a time window of at most 31 days to request coverage.'}</p>
      : data ? <>
        <p className="text-xs">{!data.meta.sources.recordings.authorized ? (ar ? 'تغطية التسجيلات غير مصرح بها.' : 'Recording coverage is not authorized.') : data.meta.complete ? (ar ? 'اكتمل فحص البيانات للفترة المطلوبة.' : 'Metadata scan complete for the requested window.') : (ar ? 'نتائج جزئية؛ بقية الفترة غير معروفة.' : 'Partial scan; the remaining window is unknown.')}</p>
        <p className="text-xs">{ar ? 'عدد السجلات المفحوصة' : 'Metadata rows scanned'}: {data.meta.scannedRecords} / {data.meta.scanLimit}</p>
        {data.meta.dataThrough !== null ? <p className="text-xs">{ar ? 'تم الفحص حتى' : 'Scanned through'}: {format(data.meta.dataThrough)}</p> : null}
        {data.meta.sources.recordings.unknownBounds > 0 ? <p className="text-xs">{ar ? 'توجد تسجيلات بحدود زمنية غير معروفة.' : 'Some recordings have unknown capture bounds; gaps cannot be established.'}</p> : null}
        <ul className="max-h-40 space-y-1 overflow-auto text-xs">{data.data.filter(item => item.cameraId === cameraId).map(item => <li key={`${item.from}:${item.to}`}>{ar ? 'فترة تسجيل' : 'Recording interval'}: {format(item.from)} — {format(item.to)}</li>)}</ul>
        <ul className="space-y-1 text-xs">{knownRecordingGaps(data, cameraId).map(gap => <li key={`${gap.from}:${gap.to}`}>{ar ? 'لا توجد بيانات التقاط تسجيل ضمن' : 'No Recording capture metadata within'}: {format(gap.from)} — {format(gap.to)}</li>)}</ul>
        {data.meta.sources.alerts.authorized ? <p className="text-xs">{ar ? 'أحداث التنبيه في الفترة' : 'Alert occurrences in window'}: {data.meta.sources.alerts.occurrenceWindowCount ?? (ar ? 'غير معروف' : 'unknown')}</p> : null}
      </> : state.key === key && state.error ? <div role="alert" className="text-xs">{ar ? 'تعذر تحميل التغطية.' : 'Coverage could not be loaded.'}<Button variant="outline" onClick={() => setAttempt(value => value + 1)}>{ar ? 'إعادة المحاولة' : 'Retry'}</Button></div>
        : <p role="status" className="text-xs">{ar ? 'جارٍ تحميل التغطية…' : 'Loading coverage…'}</p>}
  </section>;
}
