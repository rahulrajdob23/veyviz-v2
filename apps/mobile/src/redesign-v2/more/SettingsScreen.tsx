import React, { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';

import { createBiometricFlagStorage } from '../auth/protectedStorage';
import { SectionHeader } from '../design-system/components/SectionHeader';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import { useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { SettingRow } from './components';
import {
  biometricToggleRequiresConfirmation,
  UNLOCK_DELAY_KEY,
  UNLOCK_DELAY_OPTIONS,
  unlockDelayLabel,
  type UnlockDelayOption,
} from './settingsModel';

const DEFAULT_UNLOCK_DELAY: UnlockDelayOption = 'immediately';

export function SettingsScreen() {
  const theme = useTheme();
  const services = useServices();
  const flagStorage = useMemo(() => createBiometricFlagStorage(), []);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unlockDelay, setUnlockDelay] = useState<UnlockDelayOption>(DEFAULT_UNLOCK_DELAY);

  useEffect(() => {
    void services.biometric.isEnabled().then(setBiometricEnabled);
    // ponytail: a stored preference that cannot be read falls back to the
    // safest default (immediately) rather than a guess.
    void flagStorage
      .getItemAsync(UNLOCK_DELAY_KEY)
      .then((value) => {
        if (UNLOCK_DELAY_OPTIONS.includes(value as UnlockDelayOption)) {
          setUnlockDelay(value as UnlockDelayOption);
        }
      })
      .catch(() => undefined);
  }, [services.biometric, flagStorage]);

  const handleToggle = async (next: boolean) => {
    if (biometricToggleRequiresConfirmation(next)) {
      Alert.alert('Turn off fingerprint unlock?', 'You will need your password to sign in again.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Turn off',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true);
              try {
                const confirmed = await services.onRequestReauth();
                if (confirmed) {
                  await services.biometric.disable();
                  setBiometricEnabled(false);
                }
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ]);
      return;
    }

    setBusy(true);
    try {
      await services.biometric.enable(services.session);
      setBiometricEnabled(true);
    } catch (error) {
      Alert.alert(
        'Could not enable fingerprint unlock',
        error instanceof Error ? error.message : 'This device may not support it.',
      );
    } finally {
      setBusy(false);
    }
  };

  const selectUnlockDelay = (option: UnlockDelayOption) => {
    setUnlockDelay(option);
    void flagStorage.setItemAsync(UNLOCK_DELAY_KEY, option).catch(() => undefined);
  };

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <View>
        <SectionHeader title="Security" />
        <SettingRow
          disabled={busy}
          icon="fingerprint"
          label="Fingerprint unlock"
          onValueChange={(next) => void handleToggle(next)}
          value={biometricEnabled}
        />
        {biometricEnabled ? (
          <View style={{ gap: 2 }}>
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                paddingHorizontal: theme.spacing.md,
              }}
            >
              Require unlock after
            </Text>
            {UNLOCK_DELAY_OPTIONS.map((option) => (
              <SettingRow
                icon={option === unlockDelay ? 'radio-button-checked' : 'radio-button-unchecked'}
                key={option}
                label={unlockDelayLabel(option)}
                onPress={() => selectUnlockDelay(option)}
              />
            ))}
          </View>
        ) : null}
      </View>

      <View>
        <SectionHeader title="Account" />
        <SecondaryButton label="Sign out" onPress={services.onSignOut} />
      </View>
    </ScrollView>
  );
}
