import React, { useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState, Image, type ViewToken } from 'react-native';
import { NavigationContext } from '@react-navigation/native';

import type { LocalAlertEvidencePreview } from '../../../services/mobileAlertEvidenceRuntime';
import type { AuthSession } from '../../../services/veyvizPorts';
import { useTheme } from '../../design-system/theme';
import { useOptionalServices } from '../../state/ServicesContext';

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
  const evidenceRuntime = services?.evidenceRuntime;
  const accessRevision = services?.access?.accessRevision;
  const theme = useTheme();
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  const [foreground, setForeground] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const [image, setImage] = useState<{ session: AuthSession; accessRevision?: string; preview: LocalAlertEvidencePreview }>();
  useEffect(() => {
    const blur = navigation?.addListener('blur', () => { setImage(undefined); setFocused(false); });
    const focus = navigation?.addListener('focus', () => setFocused(true));
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setImage(undefined);
      setForeground(state === 'active');
    });
    return () => { blur?.(); focus?.(); app.remove(); };
  }, [navigation]);

  useEffect(() => {
    if (!session || !evidenceRuntime || !foreground || !focused) return;
    const controller = new AbortController();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void evidenceRuntime.loadThumbnail({ session, alertId }, accessRevision, controller.signal).then((result) => {
      if (controller.signal.aborted || !result.ok) return;
      const remaining = Date.parse(result.data.expiresAt) - Date.now();
      if (!(remaining > 0)) return;
      setImage({ session, accessRevision, preview: result.data });
      expiry = setTimeout(() => setImage(undefined), remaining);
    }).catch(() => undefined);
    return () => {
      controller.abort();
      clearTimeout(expiry);
    };
  }, [accessRevision, alertId, evidenceRuntime, focused, foreground, session]);

  if (!foreground || !focused || !image || image.session !== session ||
    image.accessRevision !== accessRevision || image.preview.alertId !== alertId) return fallback;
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
