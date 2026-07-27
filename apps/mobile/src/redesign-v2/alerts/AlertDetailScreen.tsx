// apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx
//
// Self-fetching, like RecordingPlayerScreen: this is the entry point a push
// notification or a deep link lands on directly, with only `route.params` to
// go on - it must render correctly mounted straight at AlertDetail, not only
// when reached by tapping through the app.
import React, { useCallback, useEffect, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';

import type { NativeAlertEvidenceVideoSurface as NativeAlertEvidenceVideoSurfaceComponent } from '../../native/media/NativeAlertEvidenceVideoSurface';
import type { LocalAlertEvidenceClip } from '../../services/mobileAlertEvidenceRuntime';
import {
  AppShell,
  FreshnessLabel,
  HumanLocationLabel,
  PrimaryButton,
  ResourceBoundary,
  SecondaryButton,
  StatusPill,
  type StatusTone,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import { projectAlertDetail, type AlertDetailModel } from './alertDetailProjection';

declare const require: (specifier: string) => unknown;

// ponytail: lazily required, exactly like RecordingPlayerScreen's own native
// media surface. A top-level import drags expo-video into every module that
// imports this screen - including this render test's module graph - and
// there is no mock for it there. Only an actual "View Video" press needs it.
function loadEvidenceVideoSurface(): typeof NativeAlertEvidenceVideoSurfaceComponent {
  const mod = require('../../native/media/NativeAlertEvidenceVideoSurface') as {
    NativeAlertEvidenceVideoSurface: typeof NativeAlertEvidenceVideoSurfaceComponent;
  };
  return mod.NativeAlertEvidenceVideoSurface;
}

const TONE_ICON: Record<StatusTone, string> = {
  healthy: 'check-circle',
  warning: 'notifications-active',
  danger: 'error',
  intel: 'person-search',
  neutral: 'notifications',
};

export type AlertDetailRouteParams = { alertId: string };

// The parent stack (AlertsNavigator) is built by a sibling task and is not
// typed here - this screen only ever needs `route.params` and a way back,
// same shape RecordingPlayerScreen already uses for the same reason.
export type AlertDetailNavigation = {
  goBack: () => void;
  getParent?: () => { navigate: (name: string, params?: unknown) => void } | undefined;
};

function openLiveCamera(navigation: AlertDetailNavigation, cameraId: string): void {
  const parent = navigation.getParent?.();
  parent?.navigate('Tabs', {
    screen: 'Live',
    params: { screen: 'CameraDetail', params: { cameraId } },
  });
}

export function AlertDetailScreen({
  navigation,
  route,
}: {
  navigation: AlertDetailNavigation;
  route: { params: AlertDetailRouteParams };
}) {
  const theme = useTheme();
  const services = useServices();
  const liveEnabled = useCapability('live');
  const alertId = route.params.alertId;

  const loader = useCallback(async (): Promise<LoaderResult<AlertDetailModel>> => {
    const result = await services.api.getAlertDetail(services.session, alertId);
    if (!result.ok) return { ok: false, error: result.error };
    const model = projectAlertDetail(services.names, result.data.alert);
    if (!model) {
      return {
        ok: false,
        error: {
          code: 'alert_not_found',
          message: 'This alert could not be found.',
          retryable: false,
        },
      };
    }
    return { ok: true, data: model };
  }, [services, alertId]);

  const resource = useResource<AlertDetailModel>(loader);

  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const hasPreview = resource.data?.hasPreview ?? false;

  useEffect(() => {
    if (!hasPreview) return undefined;
    let cancelled = false;
    setPreviewFailed(false);
    services.evidenceRuntime
      .loadPreview({ session: services.session, alertId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setPreviewUri(result.data.uri);
        else setPreviewFailed(true);
      })
      .catch(() => {
        if (!cancelled) setPreviewFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hasPreview, services, alertId]);

  const [clipSource, setClipSource] = useState<LocalAlertEvidenceClip['source'] | null>(null);
  const [clipLoading, setClipLoading] = useState(false);
  const [clipFailed, setClipFailed] = useState(false);

  const onViewVideo = useCallback(() => {
    setClipLoading(true);
    setClipFailed(false);
    services.evidenceRuntime
      .prepareClipPlayback({ session: services.session, alertId })
      .then((result) => {
        setClipLoading(false);
        if (result.ok) setClipSource(result.data.source);
        else setClipFailed(true);
      })
      .catch(() => {
        setClipLoading(false);
        setClipFailed(true);
      });
  }, [services, alertId]);

  const EvidenceVideoSurface = clipSource ? loadEvidenceVideoSurface() : null;

  return (
    <AppShell title="Alert detail" onBack={navigation.goBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          state={resource}
          emptyTitle="This alert could not be found."
          emptyBody="It may have been resolved or is outside your current scope."
          onRetry={resource.reload}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.md }}>
              <StatusPill icon={TONE_ICON[model.tone]} label={model.toneLabel} tone={model.tone} />

              <Text
                style={{
                  color: theme.color.text,
                  fontSize: theme.fontSize.title,
                  fontWeight: theme.fontWeight.bold,
                  fontFamily: theme.fontFamily.bold,
                }}
              >
                {model.title}
              </Text>

              <FreshnessLabel observedAt={model.occurredAt} />

              {model.site || model.zone ? (
                <HumanLocationLabel site={model.site ?? ''} zone={model.zone ?? undefined} />
              ) : null}

              {model.camera ? (
                <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
                  {model.camera}
                </Text>
              ) : null}

              {/* Watchlist person name only - never a match score. */}
              {model.watchlistPersonName ? (
                <Text
                  style={{
                    color: theme.color.intel,
                    fontSize: theme.fontSize.body,
                    fontWeight: theme.fontWeight.semibold,
                    fontFamily: theme.fontFamily.semibold,
                  }}
                >
                  {model.watchlistPersonName}
                </Text>
              ) : null}

              {model.hasPreview ? (
                <View style={{ gap: theme.spacing.xs }}>
                  <Text
                    style={{
                      color: theme.color.text2,
                      fontSize: theme.fontSize.label,
                      fontWeight: theme.fontWeight.medium,
                      fontFamily: theme.fontFamily.medium,
                    }}
                  >
                    Still evidence
                  </Text>
                  {/* The large still is visible immediately - never behind a tap. */}
                  {previewUri ? (
                    <Image
                      accessibilityLabel={`${model.title} still evidence`}
                      resizeMode="cover"
                      source={{ uri: previewUri }}
                      style={{
                        width: '100%',
                        aspectRatio: 16 / 9,
                        borderRadius: theme.radius.lg,
                        backgroundColor: theme.color.surface2,
                      }}
                    />
                  ) : (
                    <View
                      style={{
                        width: '100%',
                        aspectRatio: 16 / 9,
                        borderRadius: theme.radius.lg,
                        backgroundColor: theme.color.surface2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.label }}>
                        {previewFailed
                          ? 'Evidence could not be loaded'
                          : 'Evidence is being prepared'}
                      </Text>
                    </View>
                  )}
                </View>
              ) : null}

              {EvidenceVideoSurface ? (
                <EvidenceVideoSurface
                  label={model.title}
                  onPlaybackError={() => setClipFailed(true)}
                  source={clipSource!}
                />
              ) : clipFailed ? (
                <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.label }}>
                  This video could not be loaded.
                </Text>
              ) : null}

              <View style={{ flexDirection: 'row', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
                {liveEnabled && model.cameraId ? (
                  <PrimaryButton
                    label="Open live"
                    onPress={() => openLiveCamera(navigation, model.cameraId!)}
                  />
                ) : null}
                {model.hasClip ? (
                  <SecondaryButton
                    disabled={clipLoading}
                    disabledHint="Opening the video"
                    label="View Video"
                    onPress={onViewVideo}
                  />
                ) : null}
              </View>
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
