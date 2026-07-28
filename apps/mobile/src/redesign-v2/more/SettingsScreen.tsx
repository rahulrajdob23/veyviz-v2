import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';

import { createBiometricFlagStorage } from '../auth/protectedStorage';
import { SectionHeader } from '../design-system/components/SectionHeader';
import { useTheme, useThemeControl } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { SettingRow } from './components';
import {
  APP_BUILD_LABEL,
  biometricToggleRequiresConfirmation,
  nextTheme,
  THEME_KEY,
  themeToggleLabel,
  UNLOCK_DELAY_KEY,
  UNLOCK_DELAY_OPTIONS,
  unlockDelayLabel,
  type UnlockDelayOption,
} from './settingsModel';

const DEFAULT_UNLOCK_DELAY: UnlockDelayOption = 'immediately';

export function SettingsScreen() {
  const theme = useTheme();
  const { scheme, setScheme } = useThemeControl();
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

  const toggleTheme = () => {
    const next = nextTheme(scheme);
    setScheme(next);
    // A theme that forgets itself on every launch is not a setting. Storage
    // failure is silent for the same reason as the unlock delay above: the
    // choice still applies to this session either way.
    void flagStorage.setItemAsync(THEME_KEY, next).catch(() => undefined);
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
        <SectionHeader title="Appearance" />
        <SettingRow
          detail={themeToggleLabel(scheme)}
          icon="dark-mode"
          label="Theme"
          onPress={toggleTheme}
        />
      </View>

      <View>
        <SectionHeader title="Security" />
        <SettingRow
          detail="Password stays your backup"
          disabled={busy}
          icon="fingerprint"
          label="Fingerprint unlock"
          onValueChange={(next) => void handleToggle(next)}
          value={biometricEnabled}
        />
        {/* The delay chips stay visible whether or not fingerprint unlock is on
            (prototype 977-982). The choice is stored either way and takes effect
            the moment the toggle above is turned on, so hiding it only makes the
            owner turn the feature on to discover the setting exists. */}
        <View style={{ gap: theme.spacing.xs, paddingHorizontal: theme.spacing.md }}>
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.label,
            }}
          >
            Require unlock after
          </Text>
          <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
            {UNLOCK_DELAY_OPTIONS.map((option) => {
              const selected = option === unlockDelay;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={unlockDelayLabel(option)}
                  accessibilityState={{ selected }}
                  key={option}
                  onPress={() => selectUnlockDelay(option)}
                  style={{
                    flex: 1,
                    minHeight: theme.touch.minimum,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: theme.radius.sm,
                    borderWidth: 1,
                    borderColor: selected ? theme.color.primary : theme.color.border,
                    backgroundColor: selected ? theme.color.primarySoft : theme.color.surface,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: selected ? theme.color.primary : theme.color.text2,
                      fontSize: theme.fontSize.label,
                      fontWeight: theme.fontWeight.semibold,
                      fontFamily: theme.fontFamily.semibold,
                    }}
                  >
                    {unlockDelayLabel(option)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* No Sign out here. The design puts it in exactly one place, the More hub
          (prototype 475); a second copy buried in Settings is a second way to
          lose your session by accident. */}
      <Text
        style={{
          color: theme.color.text3,
          fontSize: theme.fontSize.caption,
          textAlign: 'center',
        }}
      >
        {APP_BUILD_LABEL}
      </Text>
    </ScrollView>
  );
}
