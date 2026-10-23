import { useTranslation } from 'react-i18next';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

import { useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { readNotificationPreferences, type NotificationPrefKey } from './settingsModel';
import { setLastRequestId } from './supportReference';

export type NotificationPreferences = Partial<Record<NotificationPrefKey, boolean>>;

// The Settings screen's notification switches. The server merges a partial
// patch (mobile-preferences.service.ts only writes the keys it was given), so
// one switch sends one key - never the whole set, which would overwrite a
// choice made on another device between our read and our write.
export function useNotificationPreferences() {
  const { t } = useTranslation('settings');
  const services = useServices();
  // What the owner has just changed, on top of whatever loaded. Kept per key so
  // a failed save snaps back only the switch that failed, and never a second
  // switch that was flipped while the first request was still in flight.
  const [changed, setChanged] = useState<NotificationPreferences>({});
  const [saving, setSaving] = useState(false);

  const loader = useCallback(async () => {
    const result = await services.api.getPreferences(services.session);
    if (!result.ok) {
      setLastRequestId(result.error.requestId, services.session);
      return result;
    }
    return { ok: true as const, data: readNotificationPreferences(result.data.notificationPrefs) };
  }, [services]);

  const state = useResource<NotificationPreferences>(loader);

  const values: NotificationPreferences = { ...(state.data ?? {}), ...changed };

  const setPreference = useCallback(
    async (key: NotificationPrefKey, next: boolean) => {
      const previous = values[key];
      setChanged((current) => ({ ...current, [key]: next }));
      setSaving(true);
      try {
        const result = await services.api.updatePreferences(services.session, {
          notificationPrefs: { [key]: next },
        });
        if (!result.ok) {
          setLastRequestId(result.error.requestId, services.session);
          throw new Error(result.error.message);
        }
        // Show what came back, not what was sent. The server is the authority on
        // what is now stored, and it answers with the whole set.
        const saved = readNotificationPreferences(result.data.notificationPrefs);
        if (typeof saved[key] === 'boolean') {
          setChanged((current) => ({ ...current, [key]: saved[key] as boolean }));
        }
      } catch {
        setChanged((current) => {
          const rest = { ...current };
          // A prior save may be newer than the original fetched preferences.
          if (typeof previous === 'boolean') rest[key] = previous;
          else delete rest[key];
          return rest;
        });
        Alert.alert(
          t('notSaved'),
          t('saveFailed'),
        );
      } finally {
        setSaving(false);
      }
    },
    [services, values, t],
  );

  return { ...state, values, saving, setPreference };
}
