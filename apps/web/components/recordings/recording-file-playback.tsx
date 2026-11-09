'use client';

import { useEffect, useRef, useState } from 'react';
import type { RecordingSegment } from '@veyviz/shared';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { catalogSegment, catalogSource, type CatalogSegment } from './catalog';
import { readCatalogPage } from './use-recording-workspace-data';
import { RecordingPreview } from './recording-preview';
import { loadedRecordingCoverage, RecordingTimeline } from './recording-timeline';

export function recordingFileKey(segment: RecordingSegment) {
  const source = catalogSource(segment);
  return JSON.stringify([source.owner, source.id, segment.cameraId, segment.start, segment.end, segment.hasMedia]);
}

export function recordingFileAtUtc(files: RecordingSegment[], cameraId: string, at: number, exclude?: string) {
  if (!Number.isSafeInteger(at) || at < 0 || at > 8.64e15) return null;
  return loadedRecordingCoverage(files, cameraId).files.find(file => file.segment.id !== exclude &&
    (file.segment.hasMedia ?? Boolean(file.segment.vaultKey)) && (file.segment as CatalogSegment).catalog?.availability !== 'unavailable' && at >= file.from && at < file.to)?.segment ?? null;
}

export type RecordingFileFilters = { siteId?: string; floorId?: string; zoneId?: string; kind?: 'all' | 'unknown' | 'event_clip'; from?: number; to?: number };

/** Continuation exists only in this mounted, explicitly started saved-file session. */
export function RecordingFilePlayback({ segment, loadedSegments, locale, canPlayback, canReadEvents, filters, onSelect, onTransition }: {
  segment: RecordingSegment; loadedSegments: RecordingSegment[]; locale: string; canPlayback: boolean; canReadEvents: boolean;
  filters: RecordingFileFilters; onSelect: (segment: RecordingSegment) => void; onTransition: (segment: RecordingSegment) => boolean;
}) {
  const scope = useAuthenticatedScope();
  const sourceKey = recordingFileKey(segment);
  const [startedSource, setStartedSource] = useState<string | null>(null);
  const [request, setRequest] = useState<{ key: string; at: number; id: number }>();
  const [position, setPosition] = useState<number>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopEpoch, setStopEpoch] = useState(0);
  const pending = useRef<AbortController>();
  const sequence = useRef(0);
  const contextKey = JSON.stringify([scope, sourceKey, canPlayback, filters.siteId, filters.floorId, filters.zoneId, filters.kind, filters.from, filters.to]);
  const current = useRef({ key: contextKey, generation: 0, onTransition });
  if (current.current.key !== contextKey) current.current = { key: contextKey, generation: current.current.generation + 1, onTransition };
  current.current.onTransition = onTransition;
  const active = canPlayback && startedSource === sourceKey;
  const arabic = locale.startsWith('ar');
  useEffect(() => () => pending.current?.abort(), [contextKey]);
  const authorityKey = JSON.stringify([scope, canPlayback, filters.siteId, filters.floorId, filters.zoneId, filters.kind, filters.from, filters.to]);
  useEffect(() => { pending.current?.abort(); setStartedSource(null); setRequest(undefined); setPosition(undefined); setBusy(false); }, [authorityKey]);
  useEffect(() => {
    if (startedSource !== sourceKey) { setStartedSource(null); setRequest(undefined); setPosition(undefined); setBusy(false); }
    // Only the explicit continuation updates the destination and started source together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  async function seekUtc(at: number, ended = false) {
    if (!active || !scope || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15 ||
        filters.from !== undefined && at < filters.from || filters.to !== undefined && at > filters.to) return;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    const generation = current.current.generation;
    const unchanged = () => !controller.signal.aborted && current.current.generation === generation;
    setBusy(true); setMessage('');
    let denied = false;
    try {
      const eligible = (file: RecordingSegment) => {
        const catalog = (file as CatalogSegment).catalog;
        return (!filters.siteId || (file as CatalogSegment).siteId === filters.siteId) &&
          (!filters.floorId || file.floorId === filters.floorId) && (!filters.zoneId || file.zoneId === filters.zoneId) &&
          (!filters.kind || filters.kind === 'all' || catalog?.kind === filters.kind);
      };
      let target = (!ended && eligible(segment) ? recordingFileAtUtc([segment], segment.cameraId, at) : null) ?? recordingFileAtUtc([...loadedSegments.filter(file => file.id !== segment.id), segment].filter(eligible), segment.cameraId, at, ended ? segment.id : undefined);
      if (!target && !ended) {
        // One bounded metadata page, with current lineage/kind filters; never scan the library or infer absence.
        const query = new URLSearchParams({ cameraId: segment.cameraId, from: String(at), to: String(at), limit: '100' });
        for (const field of ['siteId', 'floorId', 'zoneId', 'kind'] as const) if (filters[field]) query.set(field, filters[field]!);
        const response = await authenticatedFetch(scope, `/web-api/recording-catalog?${query}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) { denied = response.status === 401 || response.status === 403; throw new Error('catalog unavailable'); }
        const page = readCatalogPage(await response.json());
        target = recordingFileAtUtc(page.segments.filter(eligible), segment.cameraId, at);
      }
      if (!unchanged()) return;
      if (!target) {
        setMessage(arabic ? 'لا يوجد ملف قابل للتشغيل عند هذا الوقت في نتيجة البيانات المحدودة. هذا لا يثبت غياب التسجيل.' : 'No playable file at this time in the bounded metadata result. This does not prove footage is absent.');
        if (ended) setStartedSource(null);
        return;
      }
      const source = catalogSource(target);
      const response = await authenticatedFetch(scope, `/web-api/recording-catalog/${source.owner}/${encodeURIComponent(source.id)}`, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) { denied = response.status === 401 || response.status === 403; throw new Error('current source unavailable'); }
      const refreshed = catalogSegment((await response.json()).item);
      if (!unchanged()) return;
      const confirmed = recordingFileAtUtc([refreshed], segment.cameraId, at);
      if (!confirmed || !eligible(confirmed) || recordingFileKey(confirmed) !== recordingFileKey(target)) throw new Error('source changed');
      if (!current.current.onTransition(confirmed)) { denied = true; throw new Error('source authority changed'); }
      const key = recordingFileKey(confirmed);
      setBusy(false); setStartedSource(key); setRequest({ key, at, id: ++sequence.current }); setPosition(undefined);
    } catch {
      if (unchanged()) {
        if (denied) { setStartedSource(null); setRequest(undefined); setStopEpoch(value => value + 1); }
        setMessage(arabic ? 'تعذر التحقق من الملف أو صلاحية التشغيل الحالية. لم يتم الانتقال.' : 'The file or current playback access could not be verified. Playback did not move.');
      }
    } finally { if (unchanged()) setBusy(false); }
  }

  return <div className="space-y-4">
    <RecordingTimeline segment={segment} loadedSegments={loadedSegments} locale={locale} onSelect={file => { pending.current?.abort(); setStartedSource(null); setRequest(undefined); setStopEpoch(value => value + 1); onSelect(file); }}
      seekFrom={filters.from} seekTo={filters.to} positionUtc={position} canSeekUtc={active && !busy} onSeekUtc={at => { void seekUtc(at); }} />
    {busy ? <p role="status" className="text-sm">{arabic ? 'جارٍ التحقق من الملف وصلاحية التشغيل…' : 'Checking the file and current playback access…'}</p> : null}
    {message ? <p role="status" className="text-sm">{message}</p> : null}
    <RecordingPreview key={JSON.stringify([authorityKey, stopEpoch])} segment={segment} canPlayback={canPlayback} canReadEvents={canReadEvents} locale={locale}
      startRequest={active && request?.key === sourceKey ? request : undefined}
      onStarted={() => { setStartedSource(sourceKey); setMessage(''); }}
      onStopped={() => setStartedSource(null)}
      onPositionUtc={at => setPosition(at)}
      onEnded={at => {
        const end = (segment as CatalogSegment).catalog?.capture?.to ?? (!(segment as CatalogSegment).catalog ? Date.parse(segment.end) : NaN);
        if (at !== null && Number.isFinite(end) && Math.abs(at - end) <= 250) void seekUtc(Math.round(end), true);
        else { setStartedSource(null); setMessage(arabic ? 'انتهى الملف. لم يتم تأكيد حد التقاط مطابق للانتقال.' : 'The file ended. A matching capture boundary was not confirmed for continuation.'); }
      }} />
  </div>;
}
