'use client';

import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

import * as React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/atoms/status-dot';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { LiveCamera } from '@/lib/live-camera';
import type { StreamQuality } from '@/store/live-grid';
import WebRTCPlayer, { type WebRTCPlaybackState } from '@/components/webrtc/WebRTCPlayer';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import { useRouter } from 'next/navigation';
import { useAlertsStream } from '@/store/alertsStream';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { normalizeId } from '@/lib/normalize-id';
import { useStreamViewportDemand } from '@/hooks/use-stream-viewport-demand';
import { useLocale, useTranslations } from 'next-intl';

function resolveSdCameraId(camera: LiveCamera) {
  if (camera.cameraId) return camera.cameraId;
  if (camera.agentId && camera.id.startsWith(`${camera.agentId}-`)) {
    return camera.id.slice(camera.agentId.length + 1);
  }
  return camera.id;
}

export interface CameraCardProps {
  camera: LiveCamera;
  quality: StreamQuality;
  onQualityChange?: (quality: StreamQuality) => void | boolean | Promise<void | boolean>;
  onFullscreen?: () => void;
  onFocus?: () => void;
  isFocused?: boolean;
  tabIndex?: number;
  footer?: React.ReactNode;
  role?: React.AriaRole;
  hdError?: string | null;
  onHdPlaybackFailure?: () => void | Promise<void>;
  onViewportDemandChange?: (cameraId: string, active: boolean) => void;
  canStartViewportImmediately?: () => boolean;
}

function resolveHdCameraId(camera: LiveCamera) {
  const candidate = camera.cameraId?.trim();
  if (candidate) return candidate;
  return resolveSdCameraId(camera);
}

function StreamUnavailableSurface({ message }: { message: string }) {
  const t = useTranslations('live.cameraCard');
  return (
    <div className="flex h-full w-full items-center justify-center bg-neutral-950 text-center text-white">
      <div>
        <p className="text-sm font-medium">{t('streamUnavailable')}</p>
        <p className="text-xs opacity-70">{message}</p>
      </div>
    </div>
  );
}

export const CameraCard = React.forwardRef<HTMLDivElement, CameraCardProps>(
  (
    {
      camera,
      quality,
      onQualityChange,
      onFullscreen,
      footer,
      hdError,
      isFocused,
      onFocus,
      onHdPlaybackFailure,
      onViewportDemandChange,
      canStartViewportImmediately,
      tabIndex = -1,
      role = 'gridcell',
    },
    ref,
  ) => {
    const t = useTranslations('live.cameraCard');
    const locale = useLocale();
    const cardRef = React.useRef<HTMLDivElement | null>(null);
    const onViewportDemandChangeRef = React.useRef(onViewportDemandChange);
    const [mode, setMode] = React.useState<'HD' | 'SD'>(quality === 'hd' ? 'HD' : 'SD');
    const [connectedScope, setConnectedScope] = React.useState<string | null>(null);
    const router = useRouter();
    // Use the external cameraId (if present) to match alert stream keys.
    const primaryId = camera.cameraId ?? camera.id;
    const camKey = normalizeId(primaryId) || primaryId;
    const scope = useAuthenticatedScope();
    const newAlerts = useAlertsStream((state) =>
      scope && state.scope === scope ? (state.countsByCamera[camKey] ?? 0) : 0,
    );
    const healthState =
      camera.readinessStatus === 'unavailable' ? 'status_unavailable' : camera.healthState ??
      (camera.status === 'offline'
        ? 'offline'
        : camera.status === 'error'
          ? 'stream_fault'
          : 'status_unavailable');
    const streamOnline = camera.readinessStatus !== 'unavailable' && camera.status === 'online';
    const viewportDemandActive = useStreamViewportDemand(cardRef, {
      enabled: streamOnline,
      forceActive: Boolean(isFocused),
      canStartImmediately: canStartViewportImmediately,
    });
    const streamDemandActive = streamOnline && viewportDemandActive;
    const playbackScope = JSON.stringify([scope ?? null, camera.id, mode]);
    const playing = streamDemandActive && connectedScope === playbackScope;
    const healthLabel = t(`health.${playing ? 'streaming' : healthState}`);
    const handlePlaybackStateChange = React.useCallback((state: WebRTCPlaybackState) => {
      setConnectedScope((current) => state === 'connected' ? playbackScope :
        current === playbackScope ? null : current);
    }, [playbackScope]);

    const setCardRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        cardRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref],
    );

    React.useEffect(() => {
      setMode(quality === 'hd' ? 'HD' : 'SD');
    }, [quality]);

    React.useEffect(() => {
      onViewportDemandChangeRef.current = onViewportDemandChange;
    }, [onViewportDemandChange]);

    React.useEffect(() => {
      onViewportDemandChangeRef.current?.(camera.id, streamDemandActive);
    }, [camera.id, streamDemandActive]);

    React.useEffect(() => {
      return () => onViewportDemandChangeRef.current?.(camera.id, false);
    }, [camera.id]);

    const hdCameraId = resolveHdCameraId(camera);
    const hdAgentId = camera.agentId?.trim();

    const handleSelect = async (next: 'HD' | 'SD') => {
      if (next === 'SD') {
        setMode('SD');
        await onQualityChange?.('sd');
        return;
      }
      const accepted = await onQualityChange?.('hd');
      if (accepted === false) {
        setMode('SD');
        return;
      }
      setMode('HD');
    };

    const handleFallback = (info?: Record<string, unknown>) => {
      if (mode !== 'HD' || info?.reason === 'timeout') {
        return;
      }
      setMode('SD');
      void onHdPlaybackFailure?.();
    };

    const handleBadgeClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      router.push(`/alerts?cameraId=${encodeURIComponent(camKey)}`);
    };

    return (
      <Card
        ref={setCardRefs}
        tabIndex={tabIndex}
        role={role}
        onFocus={onFocus}
        onDoubleClick={onFullscreen}
        className={cn(
          'border-border bg-card focus-visible:ring-primary/40 dark:bg-card/70 group flex h-full flex-col gap-4 rounded-2xl border p-4 shadow-sm transition duration-200 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-0',
          isFocused && 'outline-primary/40 outline outline-2 outline-offset-0',
        )}
      >
        <CardHeader className="space-y-2 p-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <StatusDot
                status={camera.readinessStatus === 'unavailable' ? 'unknown' : camera.status}
                pulse={streamOnline}
              />
              <CardTitle className="text-base font-semibold leading-tight">{displayResourceName(camera.name, 'camera', locale)}</CardTitle>
            </div>
            {/* Site badge removed as it is now a section header */}
          </div>
          <CardDescription className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-semibold uppercase">
              {mode}
            </Badge>
            <Badge variant="outline" className="text-[10px]">
              {displayResourceName(camera.floorLabel, 'floor', locale)}
            </Badge>
            <Badge variant="outline" className="text-[10px]">
              {displayResourceName(camera.zoneLabel, 'zone', locale)}
            </Badge>
            <span aria-hidden className="text-muted-foreground/40">
              ·
            </span>
            <span>
              {typeof camera.activeIncidentCountToday === 'number'
                ? t('activeIncidentsToday', { count: camera.activeIncidentCountToday })
                : t('incidentCountUnavailable')}
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent className="flex-1 p-0">
          <div className="relative aspect-video overflow-hidden rounded-xl bg-neutral-950">
            {newAlerts > 0 && (
              <button
                type="button"
                onClick={handleBadgeClick}
                className="absolute left-2 top-2 rounded-lg bg-red-600 px-2 py-0.5 text-xs font-semibold text-white shadow"
                aria-label={t('newAlerts', { count: newAlerts })}
              >
                {newAlerts}
              </button>
            )}
            {!streamOnline ? (
              <StreamUnavailableSurface message={healthLabel} />
            ) : mode === 'SD' ? (
              <SdPlaybackSurface
                camera={camera}
                className="h-full w-full"
                fallbackSurface="live_grid"
                fallbackPriority="visible"
                demandActive={streamDemandActive}
                onPlaybackStateChange={handlePlaybackStateChange}
              />
            ) : (
              <WebRTCPlayer
                cameraId={hdCameraId}
                agentId={hdAgentId}
                whepUrl={camera.streams?.hd}
                streamPathSuffix="hd_hevc"
                skipHdControl
                onFallback={handleFallback}
                className="h-full w-full"
                demandActive={streamDemandActive}
                onPlaybackStateChange={handlePlaybackStateChange}
              />
            )}
            <div className="absolute right-2 top-2 flex gap-2">
              <button
                type="button"
                onClick={() => handleSelect('HD')}
                className={cn(
                  'rounded-md px-2 py-1 text-xs font-semibold transition-colors',
                  mode === 'HD'
                    ? 'bg-primary text-primary-foreground shadow'
                    : 'bg-black/60 text-white',
                )}
              >
                HD
              </button>
              <button
                type="button"
                onClick={() => handleSelect('SD')}
                className={cn(
                  'rounded-md px-2 py-1 text-xs font-semibold transition-colors',
                  mode === 'SD'
                    ? 'bg-primary text-primary-foreground shadow'
                    : 'bg-black/60 text-white',
                )}
              >
                SD
              </button>
            </div>
            <div className="absolute bottom-2 left-2 flex items-center gap-2">
              <Button
                size="icon"
                variant="secondary"
                className="h-7 w-7"
                onClick={onFullscreen}
                type="button"
                aria-label={t('openFullscreen')}
              >
                FS
              </Button>
            </div>
          </div>
        </CardContent>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-muted-foreground text-xs">{hdError ? t('streamUnavailable') : healthLabel}</div>
          <div className="flex items-center gap-2 self-start sm:self-auto">{footer}</div>
        </div>
      </Card>
    );
  },
);
CameraCard.displayName = 'CameraCard';
