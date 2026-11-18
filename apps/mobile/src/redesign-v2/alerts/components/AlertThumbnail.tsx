import React, { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Image, type ViewToken } from 'react-native';

import type { LocalAlertEvidencePreview } from '../../../services/mobileAlertEvidenceRuntime';
import type { AuthSession } from '../../../services/veyvizPorts';
import { useTheme } from '../../design-system/theme';
import { useOptionalServices } from '../../state/ServicesContext';

export const alertThumbnailSize = { width: 64, height: 44 };

export const alertThumbnailViewability = { minimumViewTime: 180, itemVisiblePercentThreshold: 55 };

export function useVisibleAlertThumbnailRows() {
  const [visibleKeys, setVisibleKeys] = useState<ReadonlySet<string>>(() => new Set());
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    setVisibleKeys(new Set(viewableItems.map(({ key }) => key)));
  }, []);
  return { visibleKeys, onViewableItemsChanged };
}

export function AlertThumbnail({ alertId, fallback = null }: { alertId: string; fallback?: ReactNode }) {
  const services = useOptionalServices();
  const session = services?.session;
  const evidenceRuntime = services?.evidenceRuntime;
  const theme = useTheme();
  const [image, setImage] = useState<{ session: AuthSession; preview: LocalAlertEvidencePreview }>();

  useEffect(() => {
    if (!session || !evidenceRuntime) return;
    let active = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void evidenceRuntime.loadPreview({ session, alertId }).then((result) => {
      if (!active || !result.ok) return;
      const remaining = Date.parse(result.data.expiresAt) - Date.now();
      if (!(remaining > 0)) return;
      setImage({ session, preview: result.data });
      expiry = setTimeout(() => setImage(undefined), remaining);
    }).catch(() => undefined);
    return () => {
      active = false;
      clearTimeout(expiry);
    };
  }, [alertId, evidenceRuntime, session]);

  if (!image || image.session !== session || image.preview.alertId !== alertId) return fallback;
  return (
    <Image
      accessible={false}
      testID="alert-thumbnail"
      source={{ uri: image.preview.uri }}
      resizeMode="cover"
      onError={() => setImage(undefined)}
      style={{ ...alertThumbnailSize, borderRadius: theme.radius.sm }}
    />
  );
}
