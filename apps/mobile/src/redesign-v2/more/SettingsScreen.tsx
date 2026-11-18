import { useTranslation } from 'react-i18next';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';

import { createBiometricFlagStorage, type UnlockMethod } from '../auth/protectedStorage';
import { Icon } from '../design-system/components/Icon';
import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { SectionHeader } from '../design-system/components/SectionHeader';
import { useTheme, useThemeControl } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { pushReadinessCopy, usePushReadiness } from '../push/nativePushListeners';
import { SettingRow } from './components';
import { LanguagePicker } from './LanguagePicker';
import {
  biometricToggleRequiresConfirmation,
  nextTheme,
  NOTIFICATION_PREF_ROWS,
  DEFAULT_UNLOCK_DELAY,
  readUnlockDelay,
  THEME_KEY,
  themeToggleLabel,
  UNLOCK_DELAY_OPTIONS,
  unlockDelayLabel,
  writeUnlockDelay,
  type UnlockDelayOption,
} from './settingsModel';
import { useNotificationPreferences } from './usePreferences';

// The design puts every row in a section inside one bordered card, with a
// divider between rows and none after the last (prototype 968, 986).
// MoreHubScreen.tsx:133-158 already builds this exact card for its own rows;
// it is copied here rather than imported because this agent owns only
// SettingsScreen.tsx (see crossFileRequests for lifting both into one shared
// SettingGroup component instead of two copies of the same wrapper).
//
// Without this card, every row read as loose text floating on the bare page -
// nothing told the owner where "Security" stopped and "Notifications" started
// except a bold word, and four notification switches looked like unrelated
// controls rather than one group.
function SettingCard({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  // `ReactNode[]` here would force every caller to pass two or more rows, and the
  // Appearance card has exactly one. Children.toArray also drops the nulls a
  // conditionally-rendered row leaves behind, which a bare .map would have turned
  // into an empty divider line under nothing.
  const rows = React.Children.toArray(children);
  return (
    <View
      style={{
        backgroundColor: theme.color.surface,
        borderColor: theme.color.border,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        overflow: 'hidden',
      }}
    >
      {rows.map((child, index) => (
        <View
          // Children.toArray assigns each row its own stable key, so this is the
          // element's identity rather than its position in the list.
          key={(child as { key?: string }).key ?? index}
          style={
            index === rows.length - 1
              ? undefined
              : { borderBottomWidth: 1, borderBottomColor: theme.color.border }
          }
        >
          {child}
        </View>
      ))}
    </View>
  );
}

export function SettingsScreen() {
  const { t } = useTranslation('settings');
  const theme = useTheme();
  const { scheme, setScheme } = useThemeControl();
  const services = useServices();
  const pushReadiness = usePushReadiness();
  const flagStorage = useMemo(() => createBiometricFlagStorage(), []);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [screenLockEnabled, setScreenLockEnabled] = useState(false);
  const [screenLockAvailable, setScreenLockAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unlockDelay, setUnlockDelay] = useState<UnlockDelayOption>(DEFAULT_UNLOCK_DELAY);
  const [unlockDelayUnreadable, setUnlockDelayUnreadable] = useState(false);
  const prefs = useNotificationPreferences();

  useEffect(() => {
    void Promise.all([services.biometric.isEnabled(), services.biometric.usesScreenLock?.()]).then(([enabled, screenLock]) => {
      setBiometricEnabled(enabled && !screenLock);
      setScreenLockEnabled(enabled && Boolean(screenLock));
    });
    void services.biometric.canUseScreenLock?.().then(setScreenLockAvailable);
    // readUnlockDelay is the same reader RedesignV2App's useStoredUnlockDelay uses, so the
    // chip drawn as selected and the delay actually applied are the same value - including
    // when the store cannot be read at all, where both fail closed to 'Immediately'. That
    // case is not silent: `unreadable` puts a line under the chips saying the saved choice
    // could not be read, because otherwise the chip claims to be the owner's answer.
    void readUnlockDelay(flagStorage).then(({ option, unreadable }) => {
      setUnlockDelay(option);
      setUnlockDelayUnreadable(unreadable);
    });
  }, [services.biometric, flagStorage]);

  const handleToggle = async (next: boolean, method: UnlockMethod = 'fingerprint') => {
    const screenLock = method === 'screen-lock';
    const setEnabled = screenLock ? setScreenLockEnabled : setBiometricEnabled;
    if (busy || (next && (screenLock ? biometricEnabled : screenLockEnabled))) return;
    if (biometricToggleRequiresConfirmation(next)) {
      Alert.alert(t(screenLock ? 'disableScreenLockTitle' : 'disableTitle'), t('disableBody'), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('turnOff'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true);
              try {
                const confirmed = await services.onRequestReauth();
                if (confirmed) {
                  await services.biometric.disable();
                  setEnabled(false);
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
      if (screenLock) await services.biometric.enable(services.session, method);
      else await services.biometric.enable(services.session);
      setEnabled(true);
    } catch {
      Alert.alert(
        t(screenLock ? 'screenLockEnableFailed' : 'enableFailed'),
        t(screenLock ? 'screenLockDetail' : 'enableFailedBody'),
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
    // The chip moves first so the tap feels immediate, which means a failed write leaves
    // the screen stating a security setting that was never stored. So the chip goes back
    // to what is actually in force and the owner is told, rather than being left believing
    // their phone locks on a schedule it does not.
    const previous = unlockDelay;
    setUnlockDelay(option);
    void writeUnlockDelay(flagStorage, option).then((saved) => {
      if (saved) {
        setUnlockDelayUnreadable(false);
        return;
      }
      setUnlockDelay(previous);
      Alert.alert(t('unlockSaveFailedTitle'), t('unlockSaveFailedBody'));
    });
  };

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <View>
        <SectionHeader title={t('appearance')} />
        <SettingCard>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('themeAction', { mode: themeToggleLabel(scheme, t) })}
            onPress={toggleTheme}
            style={{
              minHeight: theme.touch.minimum + 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: theme.spacing.sm,
              paddingHorizontal: theme.spacing.md,
              paddingVertical: theme.spacing.sm,
            }}
          >
            <Icon color={theme.color.text2} name="dark-mode" size={22} />
            <Text
              style={{
                flex: 1,
                color: theme.color.text,
                fontSize: theme.fontSize.body,
                fontFamily: theme.fontFamily.regular,
              }}
            >
              {t('theme')}
            </Text>
            {/* A grey subtitle under "Theme" used to read as a claim about the
                current mode ("you are in dark mode"), which is backwards - this
                row offers to switch TO the named mode, it does not describe the
                one you are in. Blue-on-the-right is what every other
                tap-to-change control on this screen uses; grey-underneath is
                reserved for a row that describes its own current state
                (prototype 970). */}
            <Text
              style={{
                color: theme.color.primary,
                fontSize: theme.fontSize.label,
                fontWeight: theme.fontWeight.semibold,
                fontFamily: theme.fontFamily.semibold,
              }}
            >
              {themeToggleLabel(scheme, t)}
            </Text>
            <Icon color={theme.color.text3} name="forward" size={20} />
          </Pressable>
        </SettingCard>
      </View>

      <LanguagePicker />

      <View>
        <SectionHeader title={t('security')} />
        <SettingCard>
          <SettingRow
            detail={t(screenLockEnabled ? 'turnOffScreenLockFirst' : 'backup')}
            disabled={busy || screenLockEnabled}
            icon="fingerprint"
            label={t('fingerprint')}
            onValueChange={(next) => void handleToggle(next)}
            value={biometricEnabled}
          />
          {screenLockAvailable || screenLockEnabled ? <SettingRow
            detail={t(biometricEnabled ? 'turnOffFingerprintFirst' : 'screenLockDetail')}
            disabled={busy || biometricEnabled}
            icon="lock"
            label={t('screenLock')}
            onValueChange={(next) => void handleToggle(next, 'screen-lock')}
            value={screenLockEnabled}
          /> : null}
          {/* The delay chips stay visible whether or not fingerprint unlock is on
              (prototype 977-982). The choice is stored either way and takes effect
              the moment the toggle above is turned on, so hiding it only makes the
              owner turn the feature on to discover the setting exists. */}
          <View style={{ gap: theme.spacing.xs, padding: theme.spacing.md }}>
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                fontFamily: theme.fontFamily.medium,
              }}
            >
              {t('unlockAfter')}
            </Text>
            {/* Four equal-width chips forced onto one line truncated the
                longest label ("Immediately") on a narrow phone, and shrinking
                the font to fit fought the owner's own text-size setting. Wrapping
                into two columns instead gives each chip room to keep its own
                font size and its full word, at any width and any font scale. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
              {UNLOCK_DELAY_OPTIONS.map((option) => {
                const selected = option === unlockDelay;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={unlockDelayLabel(option, t)}
                    accessibilityState={{ selected }}
                    key={option}
                    onPress={() => selectUnlockDelay(option)}
                    style={{
                      flexBasis: '47%',
                      flexGrow: 1,
                      minHeight: theme.touch.minimum,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: theme.spacing.xxs,
                      borderRadius: theme.radius.sm,
                      borderWidth: 1,
                      paddingHorizontal: theme.spacing.xs,
                      // Solid fill for the selected chip, not a pale tint - a tint
                      // plus a blue outline read as identical to every other chip
                      // in sunlight, or to a colour-blind owner, on a security
                      // control used outdoors (prototype 980).
                      borderColor: selected ? theme.color.primary : theme.color.border,
                      backgroundColor: selected ? theme.color.primary : theme.color.surface2,
                    }}
                  >
                    {/* A shape, not just a hue, says which one is on - the same
                        check mark the design uses for "this is the one you picked"
                        elsewhere (site picker, workspace switcher). */}
                    {selected ? <Icon color={theme.color.surface} name="check" size={14} /> : null}
                    <Text
                      style={{
                        flexShrink: 1,
                        textAlign: 'center',
                        color: selected ? theme.color.surface : theme.color.text2,
                        fontSize: theme.fontSize.label,
                        fontWeight: theme.fontWeight.semibold,
                        fontFamily: theme.fontFamily.semibold,
                      }}
                    >
                      {unlockDelayLabel(option, t)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {unlockDelayUnreadable ? (
              <Text
                style={{
                  color: theme.color.warning,
                  fontSize: theme.fontSize.caption,
                  fontFamily: theme.fontFamily.regular,
                }}
              >
                {t('unlockUnreadable')}
              </Text>
            ) : null}
          </View>
        </SettingCard>
      </View>

      <View>
        <SectionHeader title={t('notifications')} />
        {/* Every switch here is a real stored preference, but nothing is being
            delivered to this handset yet, so the note is not decoration - without
            it a switch left on reads as a promise that alerts will arrive. It
            sits above the card because it is true regardless of whether the
            choices below have loaded, failed, or are still loading. */}
        <Text
          style={{
            color: theme.color.text3,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
            paddingHorizontal: theme.spacing.xxs,
            paddingBottom: theme.spacing.xs,
          }}
        >
          {t('deliveryNote')} {pushReadinessCopy(pushReadiness)}
        </Text>
        {/* A bare "could not be loaded" sentence with no button used to be the
            whole failure state - including when the real cause was an expired
            session, which left the owner with no way back to sign-in short of
            force-quitting the app. ResourceBoundary gives every cause its own
            correct copy and a working action for free. */}
        <ResourceBoundary
          emptyBody={t('emptyChoices')}
          emptyTitle={t('emptyChoicesTitle')}
          onRetry={prefs.reload}
          state={prefs}
        >
          {() => {
            const rows = NOTIFICATION_PREF_ROWS.filter(
              // A switch is only drawn for a choice the server actually sent. One
              // drawn for a missing key would show an on/off position nobody chose.
              (row) => typeof prefs.values[row.key] === 'boolean',
            );
            if (rows.length === 0) return null;
            return (
              <SettingCard>
                {rows.map((row) => (
                  <SettingRow
                    detail={t('preferences.' + row.key + '.detail')}
                    disabled={prefs.saving}
                    icon={row.icon}
                    key={row.key}
                    label={t('preferences.' + row.key + '.label')}
                    onValueChange={(next) => void prefs.setPreference(row.key, next)}
                    value={prefs.values[row.key] as boolean}
                  />
                ))}
              </SettingCard>
            );
          }}
        </ResourceBoundary>
      </View>

      {/* No Sign out here. The design puts it in exactly one place, the More hub
          (prototype 475); a second copy buried in Settings is a second way to
          lose your session by accident. */}
      <Text
        style={{
          color: theme.color.text3,
          fontSize: theme.fontSize.caption,
          fontFamily: theme.fontFamily.regular,
          textAlign: 'center',
        }}
      >
        {t('more:buildLabel')}
      </Text>
    </ScrollView>
  );
}
