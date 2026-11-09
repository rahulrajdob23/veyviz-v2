'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { HistoricalCapabilityReplySchema, HistoricalSourceDiscoveryReplySchema, type HistoricalSessionView } from '@veyviz/contracts/dist/recording-historical-session';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { Button } from '@/components/ui/button';
import { browserHistoricalCodecs, historicalJson, openHistoricalPeer, type HistoricalSource } from './historical-client';
import { RecordingEvents } from './recording-events';

type Props = { cameraResourceId: string; from?: number; to?: number; canPlayback: boolean; canReadEvents?: boolean; locale: string };
export function HistoricalRecordingPlayer(props: Props) {
  const scope = useAuthenticatedScope();
  return <HistoricalSession key={JSON.stringify([scope, props.cameraResourceId, props.from, props.to, props.canPlayback])} {...props} scope={scope} />;
}
function HistoricalSession({ cameraResourceId, from, to, canPlayback, canReadEvents = false, locale, scope }: Props & { scope: string | null }) {
  const ar = locale.startsWith('ar');
  const [sources, setSources] = useState<HistoricalSource[]>([]);
  const [selected, setSelected] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [metadata, setMetadata] = useState<'loading' | 'available' | 'unavailable' | 'failed'>('loading');
  const [started, setStarted] = useState(false);
  const [displayed, setDisplayed] = useState(false);
  const [view, setView] = useState<HistoricalSessionView | null>(null);
  const [frameUtc, setFrameUtc] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState(false);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const [seekTo, setSeekTo] = useState(0);
  const seekEdited = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const runtime = useRef<Awaited<ReturnType<typeof openHistoricalPeer>> | null>(null);
  const codecs = useMemo(browserHistoricalCodecs, []);
  const eligible = canPlayback && scope && from !== undefined && to !== undefined && to > from;
  const source = sources[selected];
  const request = useMemo(() => source && codecs.length ? {
    cameraResourceId, sourceId: source.sourceId, sourceVersion: source.sourceVersion,
    from: source.from, to: source.to, acceptedCodecs: codecs, idempotencyKey: crypto.randomUUID(),
  } : null, [cameraResourceId, source, codecs]);
  useEffect(() => {
    setSources([]); setMetadata('loading'); setSelected(0);
    if (!eligible || !scope) { setMetadata('unavailable'); return; }
    const controller = new AbortController();
    const query = new URLSearchParams({ cameraResourceId, from: String(from), to: String(to) });
    void historicalJson(scope, `/sources?${query}`, controller.signal)
      .then(payload => {
        const parsed = HistoricalSourceDiscoveryReplySchema.parse(payload);
        if (parsed.sources.some(item => item.cameraResourceId !== cameraResourceId || item.from < from! || item.to > to!)) throw new Error('Historical source changed');
        const usable = parsed.sources.filter(item => item.available && item.expiresAt > Date.now() && item.to - item.from <= item.maxRangeMs && item.routes.includes('direct') && item.routes.includes('turn') && item.codecs.some(codec => codecs.includes(codec)));
        if (!controller.signal.aborted) { setSources(usable); setMetadata(usable.length ? 'loading' : 'unavailable'); }
      }).catch(() => { if (!controller.signal.aborted) setMetadata('failed'); });
    return () => controller.abort();
  }, [eligible, scope, cameraResourceId, from, to, attempt, codecs]);
  useEffect(() => {
    if (!request || !scope) return;
    const controller = new AbortController(); setMetadata('loading');
    void historicalJson(scope, '/capability', controller.signal, request).then(payload => {
      const reply = HistoricalCapabilityReplySchema.parse(payload);
      if (reply.available && (reply.sourceId !== request.sourceId || reply.sourceVersion !== request.sourceVersion || reply.from !== request.from || reply.to !== request.to)) throw new Error('Historical source changed');
      if (!controller.signal.aborted) setMetadata(reply.available ? 'available' : 'unavailable');
    }).catch(() => { if (!controller.signal.aborted) setMetadata('failed'); });
    return () => controller.abort();
  }, [request, scope]);
  useEffect(() => {
    if (!started || !request || !scope || !video.current) return;
    const controller = new AbortController(); setDisplayed(false); setView(null); setFrameUtc(null); setSeekTo(request.from); setFailed(false); setEnded(false); seekEdited.current = false;
    const playbackRequest = { ...request, idempotencyKey: crypto.randomUUID() };
    void openHistoricalPeer({ scope, request: playbackRequest, signal: controller.signal, video: video.current,
      onView: value => { if (!controller.signal.aborted) setView(value); },
      onFrameUtc: value => { if (!controller.signal.aborted) { setFrameUtc(value); if (value !== null && !seekEdited.current) setSeekTo(value); } },
      onReady: () => { if (!controller.signal.aborted) setDisplayed(true); },
      onFailure: () => { if (!controller.signal.aborted) { setStarted(false); setFailed(true); } },
      onEnded: () => { if (!controller.signal.aborted) { setStarted(false); setEnded(true); } },
      onBuffering: () => { if (!controller.signal.aborted) { setDisplayed(false); setFrameUtc(null); } },
    }).then(value => { if (controller.signal.aborted) value.close(); else runtime.current = value; })
      .catch(() => { if (!controller.signal.aborted) { setStarted(false); setFailed(true); } });
    const leave = () => { controller.abort(); setStarted(false); };
    const visibility = () => { if (document.visibilityState !== 'visible') leave(); };
    window.addEventListener('pagehide', leave); document.addEventListener('visibilitychange', visibility);
    return () => { controller.abort(); runtime.current?.close(); runtime.current = null; window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', visibility); };
  }, [started, request, scope]);
  const ready = view && ((displayed && view.state === 'ready') || view.state === 'paused');
  const canFullscreen = started && displayed && document.fullscreenEnabled && typeof video.current?.requestFullscreen === 'function';
  return <section className="space-y-3 [&_button]:min-h-11" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'سجل المسجل' : 'Recorder history'}>
    <p className="text-muted-foreground text-xs">{ar ? 'مصادر المسجل المعلنة فقط. يبدأ مصدر تاريخي مستقل بعد الضغط على تشغيل؛ لا يتم التحويل إلى البث المباشر.' : 'Advertised recorder sources only. Play opens a separate historical reader. Playback stays on that source.'}</p>
    {!canPlayback ? <p role="alert">{ar ? 'ليس لديك إذن لقراءة سجل المسجل.' : 'Recorder history is not allowed.'}</p>
      : !eligible ? <p role="status">{ar ? 'اختر فترة زمنية محددة لعرض سجل المسجل.' : 'Choose an exact time window to browse recorder history.'}</p>
      : metadata === 'loading' ? <p role="status">{ar ? 'جارٍ التحقق من مصادر المسجل…' : 'Checking recorder sources…'}</p>
      : metadata === 'failed' ? <div role="alert">{ar ? 'تعذر التحقق من مصادر المسجل.' : 'Recorder sources could not be checked.'}<Button variant="outline" onClick={() => setAttempt(value => value + 1)}>{ar ? 'إعادة المحاولة' : 'Retry'}</Button></div>
      : metadata === 'unavailable' ? <p role="status">{!codecs.length ? (ar ? 'تعذر تأكيد برنامج فك ترميز متوافق.' : 'A compatible decoder could not be confirmed.') : (ar ? 'لا يوجد مصدر تاريخي متوافق معلن لهذه الفترة. قد يحتاج الموصل إلى تحديث.' : 'No compatible historical source is advertised for this window. The connector may need an update.')}</p>
      : <>
        {sources.length > 1 ? <label className="block text-sm">{ar ? 'مصدر المسجل' : 'Recorder source'}<select className="min-h-11 w-full rounded border bg-background p-2" value={selected} disabled={started} onChange={event => setSelected(Number(event.target.value))}>{sources.map((item, index) => <option key={`${item.sourceId}:${item.sourceVersion}`} value={index}>{ar ? 'المصدر' : 'Source'} {index + 1} · {new Date(item.from).toLocaleString(locale)} — {new Date(item.to).toLocaleString(locale)}</option>)}</select></label> : null}
        {!started ? <Button onClick={() => { setFailed(false); setStarted(true); }}>{ar ? 'تشغيل سجل المسجل' : 'Play recorder history'}</Button> : <Button variant="outline" onClick={() => setStarted(false)}>{ar ? 'إيقاف سجل المسجل' : 'Stop recorder history'}</Button>}
      </>}
    {started ? <video ref={video} muted playsInline className="aspect-video w-full rounded-xl bg-black" aria-label={ar ? 'فيديو سجل المسجل' : 'Recorder history video'} /> : null}
    {started && !ready ? <p role="status">{ar ? 'بانتظار إقرار المصدر وصورة مفكوكة فعلياً…' : 'Waiting for source acknowledgement and a displayed frame…'}</p> : null}
    {failed ? <p role="alert">{ar ? 'توقف التشغيل التاريخي. تحقق من المصدر ثم اضغط تشغيل للمحاولة مجدداً.' : 'Historical playback stopped. Check the source, then press Play to try again.'}</p> : null}
    {ended ? <p role="status">{ar ? 'اكتمل نطاق المصدر التاريخي.' : 'The historical source reached the end of its range.'}</p> : null}
    {canFullscreen ? <Button variant="outline" onClick={() => {
      setFullscreenFailed(false);
      void video.current?.requestFullscreen().catch(() => setFullscreenFailed(true));
    }}>{ar ? 'ملء الشاشة' : 'Fullscreen'}</Button> : null}
    {fullscreenFailed ? <p role="alert">{ar ? 'تعذر فتح ملء الشاشة؛ يظل التشغيل هنا.' : 'Fullscreen could not be opened. Playback remains here.'}</p> : null}
    {canReadEvents && request ? <RecordingEvents window={{ cameraId: request.cameraResourceId, from: request.from, to: request.to }} locale={locale}
      seekWindow={ready && view.state !== 'paused' && view.seek ? { from: view.from, to: view.to - 1 } : undefined}
      onSeekUtc={ready && view.state !== 'paused' && view.seek ? at => { void runtime.current?.control('seek', at); } : undefined} /> : null}
    {ready ? <div className="space-y-3">
      <p role="status">{view.state === 'paused' ? (ar ? 'المصدر متوقف مؤقتاً' : 'Source paused') : (ar ? 'تشغيل تاريخي مؤكد' : 'Historical frames displayed')}</p>
      {view.sourceUtcMs !== undefined ? <p className="text-xs">{ar ? 'رصد وقت قارئ المصدر' : 'Source reader time observation'}: <time dateTime={new Date(view.sourceUtcMs).toISOString()}>{new Date(view.sourceUtcMs).toISOString()} UTC</time></p> : null}
      {frameUtc !== null ? <p className="text-xs">{ar ? 'وقت الإطار المعروض' : 'Presented frame UTC'}: <time dateTime={new Date(frameUtc).toISOString()}>{new Date(frameUtc).toISOString()} UTC</time></p>
        : <p className="text-muted-foreground text-xs">{ar ? 'لم تتم مطابقة وقت الإطار المعروض والتحقق منه.' : 'Displayed frame/time alignment has not been verified.'}</p>}
      {view.mediaPositionMs !== undefined ? <p className="text-xs">{ar ? 'موضع الوسائط المؤكد' : 'Acknowledged media position'}: {view.mediaPositionMs / 1000} s</p> : null}
      {view.pause ? <Button variant="outline" onClick={() => { void runtime.current?.control(view.state === 'paused' ? 'resume' : 'pause'); }}>{view.state === 'paused' ? (ar ? 'استئناف المصدر' : 'Resume source') : (ar ? 'إيقاف المصدر مؤقتاً' : 'Pause source')}</Button> : null}
      {view.seek && view.state !== 'paused' ? <div className="space-y-2"><label className="block text-sm">{ar ? 'وقت المصدر المحدد' : 'Selected source time'}<input type="range" className="min-h-11 w-full" min={view.from} max={view.to - 1} step={1000} aria-valuetext={new Date(Math.max(view.from, Math.min(seekTo, view.to - 1))).toISOString()} value={Math.max(view.from, Math.min(seekTo, view.to - 1))} onChange={event => { seekEdited.current = true; setSeekTo(Number(event.target.value)); }} /></label><output className="block text-xs" dir="ltr">{new Date(Math.max(view.from, Math.min(seekTo, view.to - 1))).toISOString()} UTC</output><Button variant="outline" onClick={() => { void runtime.current?.control('seek', Math.max(view.from, Math.min(seekTo, view.to - 1))); }}>{ar ? 'الانتقال إلى الوقت المحدد' : 'Seek to selected time'}</Button></div> : null}
      {view.rates.length > 1 && view.state !== 'paused' ? <div role="group" aria-label={ar ? 'ضبط سرعة المصدر' : 'Set source speed'} className="flex flex-wrap gap-2">{view.rates.map(rate => <Button key={rate} variant="outline" onClick={() => { void runtime.current?.control('rate', rate); }}>{rate}×</Button>)}</div> : null}
    </div> : null}
  </section>;
}
