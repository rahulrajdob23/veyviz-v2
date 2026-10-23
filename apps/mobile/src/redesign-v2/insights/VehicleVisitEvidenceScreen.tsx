import { visitEvidenceMessage } from './insightsTranslation';
import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useState } from 'react';
import { Image, View } from 'react-native';

import type { CanonicalLprSnapshot } from '../../services/canonicalModels';
import type { MobileApiError } from '../../services/mobileApiClient';
import { mapNativeLnprMedia } from '../../services/mobileLnprPresentation';
import { EvidenceViewerScreen, type EvidenceViewerAlert } from '../alerts/EvidenceViewerScreen';
import { projectAlertDetail } from '../alerts/alertDetailProjection';
import { AppShell, ErrorState, ResourceBoundary, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';

type CaptureKind = 'entry' | 'exit';
type EvidenceTarget =
  | { owner: 'alert'; evidence: EvidenceViewerAlert }
  | { owner: 'plate'; visitId: string; kinds: CaptureKind[] }
  | { owner: 'unavailable'; message: string; state?: string };

function plateOwned(snapshot: CanonicalLprSnapshot | undefined, kind: CaptureKind) {
  return snapshot?.tag === kind && snapshot.media?.state === 'available' &&
    !snapshot.media.owner &&
    !snapshot.relationRefs?.alertRef && !snapshot.relationRefs?.evidenceRef;
}

function alertOwnedRef(snapshot: CanonicalLprSnapshot | undefined) {
  if (snapshot?.media?.state !== 'available' || snapshot.media.owner !== 'alerts') return undefined;
  return [snapshot.media.ref, snapshot.relationRefs?.alertRef]
    .map((ref) => typeof ref === 'string' ? ref.trim() : '')
    .find((ref) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(ref));
}

export function VehicleVisitEvidenceScreen({ visitId, onBack }: { visitId: string; onBack: () => void }) {
  const { t: tx } = useTranslation('insights');
  const services = useServices();
  const loader = useCallback(async (): Promise<LoaderResult<EvidenceTarget>> => {
    // The detail is re-read on viewer entry. A prior list/detail response is
    // never authority to open media after scope or permission changes.
    const visitResult = await services.api.getLnprVisitDetail(services.session, visitId);
    if (!visitResult.ok) return { ok: false, error: visitResult.error };
    const visit = visitResult.data;
    if (visit.id !== visitId) {
      return { ok: false, error: { code: 'MOBILE_MEDIA_UNAVAILABLE', message: tx('evidence.verifyFailed'), retryable: false } };
    }
    const media = mapNativeLnprMedia(visit).evidence;
    if (media.state !== 'available') {
      return { ok: true, data: { owner: 'unavailable', message: media.message, state: media.state } };
    }
    const kinds: CaptureKind[] = [];
    if (plateOwned(visit.entrySnapshot, 'entry')) kinds.push('entry');
    if (plateOwned(visit.exitSnapshot, 'exit')) kinds.push('exit');
    if (kinds.length) return { ok: true, data: { owner: 'plate', visitId, kinds } };

    const alertSnapshot = [visit.entrySnapshot, visit.exitSnapshot].some(
      (snapshot) => snapshot?.media?.state === 'available' && snapshot.media.owner === 'alerts',
    );
    const recordingSnapshot = [visit.entrySnapshot, visit.exitSnapshot].some(
      (snapshot) => snapshot?.media?.state === 'available' && snapshot.media.owner === 'recordings',
    );
    const alertRef = alertSnapshot
      ? alertOwnedRef(visit.entrySnapshot) ?? alertOwnedRef(visit.exitSnapshot)
      : recordingSnapshot
        ? undefined
        : media.alertRef;
    if (alertRef) {
      const alertResult = await services.api.getAlertDetail(services.session, alertRef);
      if (!alertResult.ok) return { ok: false, error: alertResult.error };
      const alert = projectAlertDetail(services.names, alertResult.data.alert);
      if (alert?.id === alertRef && (alert.hasPreview || alert.hasClip)) {
        return {
          ok: true,
          data: {
            owner: 'alert',
            evidence: {
              alertId: alert.id,
              title: alert.title,
              testReplay: alert.testReplay,
              cameraName: alert.camera,
              location: [alert.site, alert.zone].filter(Boolean).join(' · ') || null,
              occurredAt: alert.occurredAt,
              hasPreview: alert.hasPreview,
              hasClip: alert.hasClip,
            },
          },
        };
      }
    }
    return { ok: true, data: { owner: 'unavailable', message: tx('evidence.none') } };
  }, [services, visitId, tx]);
  const state = useResource<EvidenceTarget>(loader);

  if (state.data?.owner === 'alert') {
    return <EvidenceViewerScreen evidence={state.data.evidence} onClose={onBack} onReauthenticate={services.onRequestReauth} />;
  }
  return (
    <AppShell onBack={onBack} title={tx('evidence.title')}>
      <ResourceBoundary
        emptyBody={tx('evidence.none')}
        emptyTitle={tx('evidence.noneTitle')}
        onReauthenticate={services.onRequestReauth}
        onRetry={state.reload}
        state={state}
        style={{ flex: 1 }}
      >
        {(target) => target.owner === 'plate'
          ? <PlateCapture target={target} />
          : target.owner === 'unavailable'
            ? <ErrorState title={tx('evidence.noneTitle')} body={target.state ? visitEvidenceMessage(target.state, tx) : tx('evidence.none')} />
            : <EvidenceViewerScreen evidence={target.evidence} onClose={onBack} onReauthenticate={services.onRequestReauth} />}
      </ResourceBoundary>
    </AppShell>
  );
}

function PlateCapture({ target }: { target: Extract<EvidenceTarget, { owner: 'plate' }> }) {
  const services = useServices();
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const [kind, setKind] = useState<CaptureKind>(target.kinds[0]);
  const [media, setMedia] = useState<{ kind: CaptureKind; uri: string } | { kind: CaptureKind; error: MobileApiError } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setMedia(null);
    void services.evidenceRuntime.loadVisitSnapshot({ session: services.session, visitId: target.visitId, kind })
      .then((result) => {
        if (!cancelled) setMedia(result.ok ? { kind, uri: result.data.uri } : { kind, error: result.error });
      })
      .catch(() => {
        if (!cancelled) setMedia({ kind, error: { code: 'MOBILE_UPSTREAM_UNAVAILABLE', message: tx('evidence.loadFailed'), retryable: true } });
      });
    return () => { cancelled = true; };
  }, [services.evidenceRuntime, services.session, target.visitId, kind, attempt]);

  useEffect(() => () => { void services.evidenceRuntime.handleNavigationAway(); }, [services.evidenceRuntime]);

  return (
    <View style={{ flex: 1, gap: theme.spacing.md, padding: theme.spacing.md }}>
      {media?.kind === kind && 'uri' in media ? (
        <Image
          accessibilityLabel={tx(kind === 'entry' ? 'evidence.entryCaptureA11y' : 'evidence.exitCaptureA11y')}
          onError={() => setMedia({ kind, error: { code: 'MOBILE_MEDIA_UNAVAILABLE', message: tx('evidence.displayFailed'), retryable: true } })}
          resizeMode="contain"
          source={{ uri: media.uri }}
          style={{ flex: 1, backgroundColor: theme.color.surface2 }}
        />
      ) : media?.kind === kind && 'error' in media ? (
        <ErrorState
          title={media.error.code === 'MOBILE_PERMISSION_DENIED' ? tx('evidence.restricted') : media.error.code === 'MOBILE_SESSION_EXPIRED' ? tx('evidence.signInAgain') : tx('evidence.unavailable')}
          body={media.error.code === 'MOBILE_PERMISSION_DENIED' ? tx('evidence.restrictedMessage') : media.error.code === 'MOBILE_SESSION_EXPIRED' ? tx('evidence.sessionEnded') : tx('evidence.error')}
          onRetry={media.error.code === 'MOBILE_SESSION_EXPIRED' ? services.onRequestReauth : media.error.retryable ? () => setAttempt((value) => value + 1) : undefined}
          retryLabel={media.error.code === 'MOBILE_SESSION_EXPIRED' ? tx('evidence.signIn') : tx('tryAgain')}
        />
      ) : (
        <ErrorState title={tx('evidence.opening')} body={tx('evidence.authorizing')} />
      )}
      {target.kinds.length > 1 ? (
        <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
          {target.kinds.map((value) => (
            <SecondaryButton key={value} label={tx(value === 'entry' ? 'evidence.entryCapture' : 'evidence.exitCapture')} onPress={() => setKind(value)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
