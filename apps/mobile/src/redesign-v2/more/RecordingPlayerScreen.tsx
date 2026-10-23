import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAppLanguage } from '../i18n';

import type { NativeRecordingVideoSurface as NativeRecordingVideoSurfaceComponent } from '../../native/media/NativeRecordingVideoSurface';
import {
  createExpoRecordingPlaybackRuntimeFromEnv,
  type PrivateRecordingVideoSource,
} from '../../services/mobileRecordingPlaybackRuntime';
import { ErrorState } from '../design-system/components/ErrorState';
import { LoadingSkeleton } from '../design-system/components/LoadingSkeleton';
import { useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import type { MoreStackParamList } from './MoreNavigator';
import { projectRecordingPlayerContext } from './recordingPlayerContext';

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
  const { t } = useTranslation('recordings');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const services = useServices();
  const [source, setSource] = useState<PrivateRecordingVideoSource | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recordingDetail, setRecordingDetail] = useState<unknown>(null);
  const recordingContext = projectRecordingPlayerContext(recordingDetail, route.params.recordingId, services.names, new Date(), { locale }, t);
  const [contextUnavailable, setContextUnavailable] = useState(false);
  const [playbackOwner, setPlaybackOwner] = useState<{ session: typeof services.session; recordingId: string } | null>(null);
  const playbackAttempt = useRef(0);
  // Empty deps on purpose, and safe only because of what happens on a server switch. It is
  // worth being exact about which way round the danger runs here, because the opposite was
  // written down first: createExpoRecordingPlaybackRuntimeFromEnv resolves the address ONCE
  // and keeps the string, so this runtime's host is frozen at mount, while services.session
  // is the thing that can change underneath it. The untreated shape is therefore a NEW
  // server's token being sent to the OLD captured host - not the old token to a new host.
  //
  // It cannot happen, because a token for a different server only exists after a fresh
  // sign-in, and selecting a different server signs the phone out inside the same await
  // that changes the address (RedesignV2App.tsx), which sends the app to the sign-in screen
  // and unmounts this screen with it. Nothing below re-runs on its own in between -
  // startPlayback fires from the effect's deps or from a tap, and both are behind that
  // unmount. Keep any future runtime that outlives a sign-out re-resolving its own address.
  const runtime = useMemo(() => createExpoRecordingPlaybackRuntimeFromEnv(setSource), []);
  const recordingId = route.params.recordingId;

  const startPlayback = useCallback(() => {
    const attempt = ++playbackAttempt.current;
    setErrorMessage(null);
    setPlaybackOwner(null);
    void runtime.startPlayback({ session: services.session, recordingId }).then((result) => {
      if (attempt !== playbackAttempt.current) return;
      if (!result.ok) setErrorMessage(result.error.code === 'MOBILE_VALIDATION_FAILED' ? 'secureSession' : 'openFailedBody');
      else setPlaybackOwner({ session: services.session, recordingId });
    }).catch(() => {
      if (attempt === playbackAttempt.current) setErrorMessage('openFailedBody');
    });
  }, [runtime, services.session, recordingId]);

  useEffect(() => {
    startPlayback();
    return () => {
      ++playbackAttempt.current;
      runtime.clear();
    };
  }, [runtime, startPlayback]);

  useEffect(() => {
    let cancelled = false;
    setRecordingDetail(null);
    setContextUnavailable(false);
    // A rejected authenticated source never starts a separate metadata request.
    if (source && playbackOwner?.session === services.session && playbackOwner.recordingId === recordingId) {
      void Promise.resolve().then(() => services.api.getRecordingDetail(services.session, recordingId)).then((result) => {
        if (cancelled) return;
        const context = result.ok ? projectRecordingPlayerContext(result.data, recordingId, services.names) : null;
        setRecordingDetail(context && result.ok ? result.data : null);
        setContextUnavailable(context === null);
      }).catch(() => {
        if (!cancelled) setContextUnavailable(true);
      });
    }
    return () => { cancelled = true; };
  }, [source, playbackOwner, services.api, services.session, services.names, recordingId]);

  const goBack = () => navigation.goBack();
  const handlePlaybackError = useCallback(() => setErrorMessage('alerts:protectedRecordingFailed'), []);

  if (errorMessage || !source) {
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
          {errorMessage ? (
            <ErrorState
              body={t(errorMessage)}
              onRetry={startPlayback}
              title={t('openFailed')}
            />
          ) : <LoadingSkeleton />}
        </View>
      </View>
    );
  }

  const Surface = loadNativeRecordingVideoSurface();
  return <Surface embedded hideCloseButton cameraName={recordingContext?.cameraName} momentLabel={recordingContext?.momentLabel} contextUnavailable={contextUnavailable} onClose={goBack} onPlaybackError={handlePlaybackError} source={source} />;
}
