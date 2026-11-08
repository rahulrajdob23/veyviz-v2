import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { HistoricalCapabilityReplySchema, HistoricalSourceDiscoveryReplySchema } from '../../../../../libs/contracts/src/recording-historical-session';
import { nativeHistoricalCodecs, openMobileHistoricalRecording, type HistoricalSessionView } from '../../services/mobileHistoricalRecordingRuntime';
import { useServices } from '../state/ServicesContext';
import { useTheme } from '../design-system/theme';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import type { RawLiveVideoView } from '../../native/media/NativeLiveVideoSurface';

declare const require: (specifier: string) => unknown;
type Props = { cameraResourceId: string; from: number; to: number; canPlayback: boolean; subscribeBlur?: (listener: () => void) => (() => void) | undefined };
export function HistoricalRecordingPlayer(props: Props) {
  const services = useServices();
  const identity = useRef({ session: services.session, generation: 0 });
  if (identity.current.session !== services.session) identity.current = { session: services.session, generation: identity.current.generation + 1 };
  return <HistoricalSession key={JSON.stringify([identity.current.generation, props.cameraResourceId, props.from, props.to, props.canPlayback])} {...props} />;
}
function HistoricalSession({ cameraResourceId, from, to, canPlayback, subscribeBlur }: Props) {
  const services = useServices(); const theme = useTheme(); const { t } = useTranslation('recordings');
  const [sources, setSources] = useState<ReturnType<typeof HistoricalSourceDiscoveryReplySchema.parse>['sources']>([]);
  const [selected, setSelected] = useState(0); const [attempt, setAttempt] = useState(0);
  const [metadata, setMetadata] = useState<'loading' | 'available' | 'unavailable' | 'failed'>('loading');
  const [started, setStarted] = useState(false); const [streamUrl, setStreamUrl] = useState<string>();
  const [decoded, setDecoded] = useState(false); const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState(false);
  const [view, setView] = useState<HistoricalSessionView | null>(null);
  const runtime = useRef<Awaited<ReturnType<typeof openMobileHistoricalRecording>> | null>(null);
  const codecs = useMemo(() => nativeHistoricalCodecs(), []);
  const source = sources[selected];
  const request = useMemo(() => source && codecs.length ? {
    cameraResourceId, sourceId: source.sourceId, sourceVersion: source.sourceVersion,
    from: source.from, to: source.to, acceptedCodecs: codecs,
    idempotencyKey: (require('expo-crypto') as { randomUUID(): string }).randomUUID(),
  } : null, [source, cameraResourceId, codecs]);
  useEffect(() => {
    setSources([]); setSelected(0); setMetadata('loading');
    if (!canPlayback || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) { setMetadata('unavailable'); return; }
    const controller = new AbortController();
    void services.api.getHistoricalRecordingSources(services.session, { cameraResourceId, from, to }, controller.signal)
      .then(result => {
        if (!result.ok) throw new Error('History sources unavailable');
        const data = HistoricalSourceDiscoveryReplySchema.parse(result.data);
        if (data.sources.some(item => item.cameraResourceId !== cameraResourceId || item.from < from || item.to > to)) throw new Error('History source changed');
        const compatible = data.sources.filter(item => item.available && item.expiresAt > Date.now() && item.to - item.from <= item.maxRangeMs && item.routes.includes('direct') && item.routes.includes('turn') && item.codecs.some(codec => codecs.includes(codec)));
        if (!controller.signal.aborted) { setSources(compatible); setMetadata(compatible.length ? 'loading' : 'unavailable'); }
      }).catch(() => { if (!controller.signal.aborted) setMetadata('failed'); });
    return () => controller.abort();
  }, [services.api, services.session, cameraResourceId, from, to, canPlayback, attempt, codecs]);
  useEffect(() => {
    if (!request || !canPlayback) return;
    const controller = new AbortController(); setMetadata('loading');
    void services.api.getHistoricalRecordingCapability(services.session, request, controller.signal).then(result => {
      if (!result.ok) throw new Error('History capability unavailable');
      const data = HistoricalCapabilityReplySchema.parse(result.data);
      if (data.available && (data.sourceId !== request.sourceId || data.sourceVersion !== request.sourceVersion || data.from !== request.from || data.to !== request.to)) throw new Error('History source changed');
      if (!controller.signal.aborted) setMetadata(data.available ? 'available' : 'unavailable');
    }).catch(() => { if (!controller.signal.aborted) setMetadata('failed'); });
    return () => controller.abort();
  }, [request, services.api, services.session, canPlayback]);
  useEffect(() => {
    if (!started || !request || !canPlayback) return;
    const controller = new AbortController(); setDecoded(false); setStreamUrl(undefined); setView(null); setFailed(false); setEnded(false);
    const playbackRequest = { ...request, idempotencyKey: (require('expo-crypto') as { randomUUID(): string }).randomUUID() };
    void openMobileHistoricalRecording({ api: services.api, session: services.session, request: playbackRequest, signal: controller.signal,
      onStream: value => { if (!controller.signal.aborted) setStreamUrl(value); },
      onView: value => { if (!controller.signal.aborted) setView(value); },
      onReady: () => { if (!controller.signal.aborted) setDecoded(true); },
      onFailure: () => { if (!controller.signal.aborted) { setStarted(false); setStreamUrl(undefined); setFailed(true); } },
      onEnded: () => { if (!controller.signal.aborted) { setStarted(false); setStreamUrl(undefined); setEnded(true); } },
      onBuffering: () => { if (!controller.signal.aborted) setDecoded(false); },
    }).then(value => { if (controller.signal.aborted) value.close(); else runtime.current = value; })
      .catch(() => { if (!controller.signal.aborted) { setStarted(false); setStreamUrl(undefined); setFailed(true); } });
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') { controller.abort(); setStarted(false); setStreamUrl(undefined); } });
    const blur = subscribeBlur?.(() => { controller.abort(); setStarted(false); setStreamUrl(undefined); });
    return () => { controller.abort(); runtime.current?.close(); runtime.current = null; subscription.remove(); blur?.(); };
  }, [started, request, canPlayback, services.api, services.session, subscribeBlur]);
  const ready = view && ((decoded && view.state === 'ready') || view.state === 'paused');
  let Surface: typeof RawLiveVideoView | undefined;
  if (started && streamUrl) Surface = (require('../../native/media/NativeLiveVideoSurface') as { RawLiveVideoView: typeof RawLiveVideoView }).RawLiveVideoView;
  return <View style={{ gap: theme.spacing.md }}>
    <Text style={{ color: theme.color.text2 }}>{t('historyPassive')}</Text>
    {!canPlayback ? <Text accessibilityRole="alert" style={{ color: theme.color.text }}>{t('playbackNotAllowed')}</Text>
      : metadata === 'loading' ? <Text accessibilityRole="text" style={{ color: theme.color.text }}>{t('historyChecking')}</Text>
      : metadata === 'failed' ? <><Text accessibilityRole="alert" style={{ color: theme.color.text }}>{t('historyFailed')}</Text><SecondaryButton label={t('historyRetry')} onPress={() => setAttempt(value => value + 1)} /></>
      : metadata === 'unavailable' ? <Text style={{ color: theme.color.text }}>{codecs.length ? t('historyUnavailable') : t('historyCodecUnavailable')}</Text>
      : <>
        {sources.length > 1 && !started ? sources.map((item, index) => <SecondaryButton key={`${item.sourceId}:${item.sourceVersion}`} label={t('historySource', { number: index + 1 })} onPress={() => setSelected(index)} disabled={index === selected} />) : null}
        <SecondaryButton label={t(started ? 'historyStop' : 'historyPlay')} onPress={() => setStarted(value => !value)} />
      </>}
    {Surface && streamUrl ? <Surface streamUrl={streamUrl} objectFit="contain" showConnectionBadge={false} showStartupSlow={false} style={{ width: '100%', aspectRatio: 16 / 9 }} /> : null}
    {started && !ready ? <Text style={{ color: theme.color.text }}>{t('historyWaiting')}</Text> : null}
    {failed ? <Text accessibilityRole="alert" style={{ color: theme.color.text }}>{t('historyFailed')}</Text> : null}
    {ended ? <Text style={{ color: theme.color.text }}>{t('historyEnded')}</Text> : null}
    {ready ? <>
      <Text style={{ color: theme.color.text }}>{t(view.state === 'paused' ? 'historyPaused' : 'historyDecoded')}</Text>
      {view.sourceUtcMs !== undefined ? <><Text style={{ color: theme.color.text2 }}>{t('historyTimeObservation')}</Text><Text style={{ color: theme.color.text }}>{new Date(view.sourceUtcMs).toISOString()} UTC</Text></> : null}
      <Text style={{ color: theme.color.text2 }}>{t('historyFrameTimeUnverified')}</Text>
      {view.mediaPositionMs !== undefined ? <Text style={{ color: theme.color.text2 }}>{t('historyPosition', { seconds: view.mediaPositionMs / 1000 })}</Text> : null}
      {view.pause ? <SecondaryButton label={t(view.state === 'paused' ? 'historyResume' : 'historyPause')} onPress={() => { void runtime.current?.control(view.state === 'paused' ? 'resume' : 'pause'); }} /> : null}
      {view.seek && view.state !== 'paused' && view.sourceUtcMs !== undefined ? <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        <SecondaryButton label={t('historyBack10')} onPress={() => { void runtime.current?.control('seek', Math.max(view.from, view.sourceUtcMs! - 10000)); }} />
        <SecondaryButton label={t('historyForward10')} onPress={() => { void runtime.current?.control('seek', Math.min(view.to - 1, view.sourceUtcMs! + 10000)); }} />
      </View> : null}
      {view.rates.length > 1 && view.state !== 'paused' ? view.rates.map(rate => <SecondaryButton key={rate} label={`${rate}×`} onPress={() => { void runtime.current?.control('rate', rate); }} />) : null}
    </> : null}
  </View>;
}
