import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image, type ViewToken } from 'react-native';

import type { LocalAlertEvidencePreview } from '../../../services/mobileAlertEvidenceRuntime';
import { useTheme } from '../../design-system/theme';
import { useScope } from '../../state/ScopeContext';
import { useOptionalServices } from '../../state/ServicesContext';
import { useVisibleAlertScreen } from '../useAlertEvidence';

export const alertThumbnailSize = { width: 64, height: 44 };

export const alertThumbnailViewability = { minimumViewTime: 60, itemVisiblePercentThreshold: 35 };

export function useVisibleAlertThumbnailRows() {
  const [visibleKeys, setVisibleKeys] = useState<ReadonlySet<string>>(() => new Set());
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const keys = new Set(viewableItems.map(({ key }) => key));
    setVisibleKeys(previous => previous.size === keys.size && Array.from(keys).every(key => previous.has(key)) ? previous : keys);
  }, []);
  return { visibleKeys, onViewableItemsChanged };
}

export function AlertThumbnail({ alertId, fallback = null, size = alertThumbnailSize }: {
  alertId: string;
  fallback?: ReactNode;
  size?: { width: number; height: number };
}) {
  const services = useOptionalServices();
  const session = services?.session;
  const workspaceId = services?.activeWorkspaceId;
  const evidenceRuntime = services?.evidenceRuntime;
  const accessRevision = services?.access?.accessRevision;
  const theme = useTheme();
  const { scopeGeneration } = useScope();
  const visible = useVisibleAlertScreen();
  const request = useMemo(() => visible && session && evidenceRuntime
    ? { alertId, session, accessRevision, evidenceRuntime }
    : null, [visible, alertId, session, workspaceId, accessRevision, scopeGeneration, evidenceRuntime]);
  const [image, setImage] = useState<{ request: NonNullable<typeof request>; preview: LocalAlertEvidencePreview }>();

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void request.evidenceRuntime.loadThumbnail({ session: request.session, alertId: request.alertId }, request.accessRevision, controller.signal).then((result) => {
      if (controller.signal.aborted || !result.ok) return;
      const remaining = Date.parse(result.data.expiresAt) - Date.now();
      if (!(remaining > 0)) return;
      setImage({ request, preview: result.data });
      expiry = setTimeout(() => setImage(undefined), remaining);
    }).catch(() => undefined);
    return () => {
      controller.abort();
      clearTimeout(expiry);
    };
  }, [request]);

  if (!request || image?.request !== request || image.preview.alertId !== alertId) return fallback;
  return (
    <Image
      accessible={false}
      testID="alert-thumbnail"
      source={{ uri: image.preview.uri }}
      resizeMode="cover"
      resizeMethod="resize"
      fadeDuration={0}
      onError={() => setImage(undefined)}
      style={{ ...size, borderRadius: theme.radius.sm }}
    />
  );
}
