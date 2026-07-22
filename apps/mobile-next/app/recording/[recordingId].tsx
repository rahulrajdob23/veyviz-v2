import React from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileRecordingDetail } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { RecordingClipPlayer } from '../../src/features/recordings/RecordingClipPlayer';
import { SecureRecordingThumbnail } from '../../src/features/recordings/SecureRecordingThumbnail';
import {
  recordingDetailFromOwner,
  relatedAlertDestination,
  relatedCameraDestination,
} from '../../src/features/recordings/recordingPresentation';
import {
  RecordingDetailPresentation,
  RecordingDetailState,
} from '../../src/ui/recordings/RecordingDetailPresentation';

type DetailFailureKind = 'denied' | 'missing' | 'offline' | 'unavailable';
type DetailFailure = Readonly<{ kind: DetailFailureKind; message: string }>;

export default function RecordingDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ recordingId?: string | string[] }>();
  const recordingId = firstParam(params.recordingId);
  const session = useMobileSession();
  const [detail, setDetail] = React.useState<MobileRecordingDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [failure, setFailure] = React.useState<DetailFailure | undefined>();
  const generation = React.useRef(0);

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !recordingId) {
      setLoading(false);
      setFailure({ kind: 'missing', message: 'This recording cannot be opened.' });
      return;
    }
    const current = ++generation.current;
    setLoading(true);
    setFailure(undefined);
    const result = await api.getRecordingDetail(session.session, recordingId);
    if (current !== generation.current) return;
    if (!result.ok) {
      setFailure(detailFailure(result.error.code));
      setLoading(false);
      return;
    }
    const typed = recordingDetailFromOwner(result.data);
    if (!typed) {
      setFailure({
        kind: 'unavailable',
        message: 'Recording details are incomplete and cannot be displayed safely.',
      });
      setLoading(false);
      return;
    }
    setDetail(typed);
    setLoading(false);
  }, [recordingId, session]);

  React.useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  if (loading)
    return (
      <RecordingDetailState
        kind="loading"
        message="Loading authorized recording..."
        onBack={() => router.back()}
      />
    );
  if (!detail || session.status !== 'authenticated') {
    const current = failure ?? { kind: 'unavailable' as const, message: 'Recording unavailable.' };
    return (
      <RecordingDetailState
        kind={current.kind}
        message={current.message}
        onBack={() => router.back()}
        onRetry={() => void load()}
      />
    );
  }

  const canLoadPrivateMedia =
    detail.availability === 'available' || detail.availability === 'partial';
  const media =
    canLoadPrivateMedia && detail.clipPath ? (
      <RecordingClipPlayer
        recordingId={detail.recordingId}
        path={detail.clipPath}
        session={session.session}
      />
    ) : canLoadPrivateMedia ? (
      <SecureRecordingThumbnail
        recordingId={detail.recordingId}
        path={detail.thumbnailPath}
        session={session.session}
      />
    ) : (
      <View
        accessibilityLabel={
          detail.availability === 'denied'
            ? 'Recording media access restricted'
            : 'Recording media unavailable'
        }
      />
    );

  return (
    <RecordingDetailPresentation
      detail={detail}
      media={media}
      onBack={() => router.back()}
      onOpenAlert={
        detail.relationship.alertId
          ? () => router.push(relatedAlertDestination(detail.relationship.alertId!))
          : undefined
      }
      onOpenCamera={() =>
        router.push(relatedCameraDestination(detail.relationship.cameraResourceId))
      }
    />
  );
}

function firstParam(value: string | string[] | undefined): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
function detailFailure(code: string): DetailFailure {
  if (code === 'HTTP_404') return { kind: 'missing', message: 'This recording no longer exists.' };
  if (code === 'HTTP_401' || code === 'HTTP_403')
    return { kind: 'denied', message: 'This account is not authorized to view this recording.' };
  if (code === 'NETWORK_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'REQUEST_TIMEOUT')
    return { kind: 'offline', message: 'Check the connection and retry.' };
  return { kind: 'unavailable', message: 'The recording service is temporarily unavailable.' };
}
