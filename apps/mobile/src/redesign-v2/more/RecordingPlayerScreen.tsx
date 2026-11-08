import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Image, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAppLanguage } from '../i18n';

import type { NativeRecordingVideoSurface as NativeRecordingVideoSurfaceComponent } from '../../native/media/NativeRecordingVideoSurface';
import {
  createExpoRecordingPlaybackRuntimeFromEnv,
  recordingPlaybackUrl,
  type PrivateRecordingVideoSource,
} from '../../services/mobileRecordingPlaybackRuntime';
import { ErrorState } from '../design-system/components/ErrorState';
import { LoadingSkeleton } from '../design-system/components/LoadingSkeleton';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import { useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import type { MoreStackParamList } from './MoreNavigator';
import { projectRecordingPlayerContext } from './recordingPlayerContext';
import { readBoolean, readRecord, readString } from '../state/records';
import { resolveMobileApiBaseUrl } from '../../services/mobileServerEndpoints';
import { useScope } from '../state/ScopeContext';

declare const require: (specifier: string) => unknown;

// ponytail: required lazily, not imported at the top of the file. A static
// top-level import here drags in expo-video the moment anything imports
// MoreNavigator - including the shared AppTabs module graph - and expo-video
// crashes under the jest-expo preset used by tests/render/v2/*.render.test.tsx
// (no mock exists for it there). Requiring it only once a real source is
// about to be shown keeps that failure scoped to an actual playback attempt,
// and this device really does have expo-video at runtime.
function loadNativeRecordingVideoSurface(): typeof NativeRecordingVideoSurfaceComponent {
  const mod = require('../../native/media/NativeRecordingVideoSurface') as {
    NativeRecordingVideoSurface: typeof NativeRecordingVideoSurfaceComponent;
  };
  return mod.NativeRecordingVideoSurface;
}

// This screen builds its own playback runtime rather than taking one from
// services. The runtime hands its source to a callback fixed at construction,
// so an instance can only ever feed the one screen that built it - which is why
// there is no shared one on the services object to reach for.
export function RecordingPlayerScreen({
  navigation,
  route,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'RecordingPlayer'>;
  route: { params: { recordingId: string } };
}) {
  const services = useServices();
  const { scope } = useScope();
  const siteScope = scope.kind === 'site' ? scope.siteId : null;
  const canRead = services.access?.granted.includes('recordings') === true;
  // Old async source callbacks remain in the old session's unmounted screen.
  const identity = useRef({ session: services.session, recordingId: route.params.recordingId, siteScope, canRead, generation: 0 });
  if (identity.current.session !== services.session || identity.current.recordingId !== route.params.recordingId || identity.current.canRead !== canRead || identity.current.siteScope !== siteScope) {
    identity.current = { session: services.session, recordingId: route.params.recordingId, siteScope, canRead, generation: identity.current.generation + 1 };
  }
  return <RecordingPlayerSession key={identity.current.generation} navigation={navigation} recordingId={route.params.recordingId} canRead={canRead} />;
}

function RecordingPlayerSession({ navigation, recordingId, canRead }: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'RecordingPlayer'>;
  recordingId: string;
  canRead: boolean;
}) {
  const { t } = useTranslation('recordings');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const services = useServices();
  const [source, setSource] = useState<PrivateRecordingVideoSource | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recordingDetail, setRecordingDetail] = useState<unknown>(null);
  const recordingContext = projectRecordingPlayerContext(recordingDetail, recordingId, services.names, new Date(), { locale }, t);
  const [contextUnavailable, setContextUnavailable] = useState(false);
  const [metadataState, setMetadataState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [metadataAttempt, setMetadataAttempt] = useState(0);
  const [stillMissing, setStillMissing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [playbackOwner, setPlaybackOwner] = useState<{ session: typeof services.session; recordingId: string } | null>(null);
  const playbackAttempt = useRef(0);
  // Server selection signs out and unmounts this screen; each authenticated session owns its runtime.
  const runtime = useMemo(() => createExpoRecordingPlaybackRuntimeFromEnv(setSource), []);
  const hasClip = readBoolean(readRecord(recordingDetail, 'recording'), 'hasClip') === true;
  const thumbnailUrl = useMemo(() => recordingPlaybackUrl(resolveMobileApiBaseUrl(), recordingId)?.replace(/\/clip$/, '/thumbnail'), [recordingId]);
  const stopPlayback = useCallback(() => {
    ++playbackAttempt.current;
    runtime.clear();
    setPlaybackOwner(null);
    setOpening(false);
  }, [runtime]);

  const startPlayback = useCallback(() => {
    if (!canRead || metadataState !== 'ready' || !hasClip) return;
    const attempt = ++playbackAttempt.current;
    setErrorMessage(null);
    setPlaybackOwner(null);
    setOpening(true);
    void runtime.startPlayback({ session: services.session, recordingId }).then((result) => {
      if (attempt !== playbackAttempt.current) return;
      setOpening(false);
      if (!result.ok) setErrorMessage(result.error.code === 'MOBILE_VALIDATION_FAILED' ? 'secureSession' : 'openFailedBody');
      else setPlaybackOwner({ session: services.session, recordingId });
    }).catch(() => {
      if (attempt === playbackAttempt.current) { setOpening(false); setErrorMessage('openFailedBody'); }
    });
  }, [runtime, services.session, recordingId, canRead, metadataState, hasClip]);

  useEffect(() => {
    return () => {
      ++playbackAttempt.current;
      runtime.clear();
    };
  }, [runtime]);

  useEffect(() => navigation.addListener?.('blur', stopPlayback), [navigation, stopPlayback]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') stopPlayback(); });
    return () => subscription.remove();
  }, [stopPlayback]);

  useEffect(() => {
    if (source && (metadataState !== 'ready' || !hasClip || !canRead)) {
      stopPlayback();
    }
  }, [source, metadataState, hasClip, canRead, stopPlayback]);

  useEffect(() => {
    let cancelled = false;
    setRecordingDetail(null);
    setContextUnavailable(false);
    setMetadataState('loading');
    if (canRead) {
      void Promise.resolve().then(() => services.api.getRecordingDetail(services.session, recordingId)).then((result) => {
        if (cancelled) return;
        const row = result.ok ? readRecord(result.data, 'recording') : null;
        if (!result.ok || readString(row, 'id', 'recordingId') !== recordingId) { setMetadataState('unavailable'); return; }
        setRecordingDetail(result.data);
        setContextUnavailable(projectRecordingPlayerContext(result.data, recordingId, services.names) === null);
        setMetadataState('ready');
      }).catch(() => {
        if (!cancelled) setMetadataState('unavailable');
      });
    }
    return () => { cancelled = true; };
  }, [canRead, services.api, services.session, recordingId, metadataAttempt]);

  const goBack = () => { stopPlayback(); navigation.goBack(); };
  const handlePlaybackError = useCallback(() => { stopPlayback(); setErrorMessage('alerts:protectedRecordingFailed'); }, [stopPlayback]);

  if (errorMessage || !source || playbackOwner?.session !== services.session || playbackOwner.recordingId !== recordingId || !canRead || !hasClip || metadataState !== 'ready') {
    return (
      <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
        {width > height ? <Pressable
          accessibilityLabel={t('closeRecording')}
          accessibilityRole="button"
          onPress={goBack}
          style={{
            alignSelf: 'flex-end',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: theme.touch.minimum,
            minWidth: theme.touch.minimum,
            margin: theme.spacing.sm,
          }}
        >
          <Text style={{ color: theme.color.text, fontFamily: theme.fontFamily.bold }}>{t('close')}</Text>
        </Pressable> : null}
        <View style={{ flex: 1, justifyContent: 'center' }}>
          {!canRead ? <Text accessibilityRole="alert" style={{ color: theme.color.text, padding: theme.spacing.md }}>{t('playbackNotAllowed')}</Text>
            : metadataState === 'loading' ? <LoadingSkeleton />
            : metadataState === 'unavailable' ? <ErrorState body={t('detailsUnavailable')} title={t('openFailed')}
              onRetry={() => setMetadataAttempt(value => value + 1)} />
            : errorMessage ? (
            <ErrorState
              body={t(errorMessage)}
              onRetry={startPlayback}
              title={t('openFailed')}
            />
          ) : opening ? <LoadingSkeleton /> : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
              {recordingContext?.cameraName ? <Text style={{ color: theme.color.text, fontFamily: theme.fontFamily.semibold, fontSize: theme.fontSize.body }}>{recordingContext.cameraName}</Text> : null}
              {recordingContext?.momentLabel ? <Text style={{ color: theme.color.text2 }}>{recordingContext.momentLabel}</Text> : null}
              {thumbnailUrl && !stillMissing ? <Image accessibilityLabel={t('recordingPreview')}
                source={{ uri: thumbnailUrl, headers: { authorization: `Bearer ${services.session.accessToken}`, 'cache-control': 'no-store' }, cache: 'reload' }}
                style={{ width: '100%', aspectRatio: 16 / 9, maxHeight: height * 0.45, borderRadius: theme.radius.md }} resizeMode="contain" onError={() => setStillMissing(true)} />
                : <Text style={{ color: theme.color.text2 }}>{t('previewUnavailable')}</Text>}
              <Text style={{ color: theme.color.text2 }}>{t('pressPlay')}</Text>
              <SecondaryButton label={t('playRecording')} onPress={startPlayback} disabled={!hasClip} disabledHint={t('notReady')} />
              {!hasClip ? <Text style={{ color: theme.color.text2 }}>{t('notReady')}</Text> : null}
            </ScrollView>
          )}
        </View>
      </View>
    );
  }

  const Surface = loadNativeRecordingVideoSurface();
  return <Surface embedded hideCloseButton cameraName={recordingContext?.cameraName} momentLabel={recordingContext?.momentLabel} contextUnavailable={contextUnavailable} onClose={goBack} onPlaybackError={handlePlaybackError} source={source} />;
}
