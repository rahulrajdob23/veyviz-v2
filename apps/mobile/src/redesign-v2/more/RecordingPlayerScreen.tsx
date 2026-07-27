import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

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

// ponytail: the shared services.playbackRuntime is wired at app start with a
// permanent no-op onSource callback (see RedesignV2App.tsx, out of scope for
// this task), so it can never actually deliver a source to any screen. This
// screen builds its own runtime instance from the same factory instead - see
// the task report for the full gap this leaves for any other feature that
// tries to use services.playbackRuntime directly.
export function RecordingPlayerScreen({
  navigation,
  route,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'RecordingPlayer'>;
  route: { params: { recordingId: string } };
}) {
  const theme = useTheme();
  const services = useServices();
  const [source, setSource] = useState<PrivateRecordingVideoSource | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const runtime = useMemo(() => createExpoRecordingPlaybackRuntimeFromEnv(setSource), []);
  const recordingId = route.params.recordingId;

  useEffect(() => {
    let cancelled = false;
    setErrorMessage(null);
    void runtime.startPlayback({ session: services.session, recordingId }).then((result) => {
      if (cancelled) return;
      if (!result.ok) setErrorMessage(result.error.message);
    });
    return () => {
      cancelled = true;
      runtime.clear();
    };
  }, [runtime, services.session, recordingId]);

  const goBack = () => navigation.goBack();

  if (errorMessage) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.color.bg, justifyContent: 'center' }}>
        <ErrorState
          body={errorMessage}
          onRetry={() => {
            setErrorMessage(null);
            void runtime.startPlayback({ session: services.session, recordingId });
          }}
          title="Could not open recording"
        />
      </View>
    );
  }

  if (!source) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.color.bg, justifyContent: 'center' }}>
        <LoadingSkeleton />
      </View>
    );
  }

  const Surface = loadNativeRecordingVideoSurface();
  return <Surface onClose={goBack} onPlaybackError={setErrorMessage} source={source} />;
}
