import React, { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { signOutConsequence } from '../auth/signOutCopy';
import { WorkspaceSwitcherSheet } from '../auth/WorkspaceSwitcherSheet';
import { Avatar, Icon } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useServices } from '../state/ServicesContext';
import { SettingRow } from './components';
import type { MoreStackParamList } from './MoreNavigator';
import { APP_BUILD_LABEL } from './settingsModel';

// A login identifier is not a person's name. DESIGN_SYSTEM.md's language rule
// forbids showing one as a label, and services.accountLabel falls back to the
// account email whenever the gateway sends no displayName. This is the guard:
// an email never reaches the card, and the business name stands in instead.
function isLoginIdentifier(label: string): boolean {
  return label.includes('@');
}

// Narrowed to the five hub-level destinations rather than the full
// MoreStackParamList: RecordingPlayer takes a recordingId and MoreHub takes
// nothing, so `navigation.navigate(row.to)` below only type-checks against
// screens that, like these five, take no params.
type MoreRow = {
  icon: string;
  label: string;
  to: 'Recordings' | 'Reports' | 'Notifications' | 'Settings' | 'Help';
};

export function MoreHubScreen({
  navigation,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'MoreHub'>;
}) {
  const theme = useTheme();
  const services = useServices();
  const hasRecordings = useCapability('recordings');
  const hasNotifications = useCapability('notifications');
  const hasReports = useCapability('reports');
  const [switcherOpen, setSwitcherOpen] = useState(false);

  // Signing out is destructive and, on this account, expensive to undo: it also removes the
  // fingerprint enrolment (see useAuthController.signOut), and re-enrolling here has
  // historically cost two prompts and sometimes failed outright. A stray tap must not do this
  // silently, so it is confirmed the same way an alert acknowledgement is - the app's own
  // pattern, not a bare JS confirm().
  // Read at the moment of the tap, not once on mount - a fast tap right
  // after opening this screen used to race the mount-time read (and a trip
  // to Settings to flip fingerprint on/off never re-ran it either), so the
  // dialog could silently drop the fingerprint sentence it owed the owner.
  const confirmSignOut = useCallback(() => {
    void services.biometric.isEnabledOrAssumed().then((biometricEnabled) => {
      Alert.alert('Sign out?', signOutConsequence(biometricEnabled), [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: services.onSignOut },
      ]);
    });
  }, [services.biometric, services.onSignOut]);

  const businessName =
    services.workspaces.find((workspace) => workspace.tenantId === services.activeWorkspaceId)
      ?.displayLabel ?? null;
  const personName =
    services.accountLabel && !isLoginIdentifier(services.accountLabel)
      ? services.accountLabel
      : null;
  // The design's card reads "Rajan Mehta" over "Mehta Group - Owner". When no
  // person's name arrives the business name moves up to the primary line rather
  // than leaving the card unnamed, and the second line is dropped rather than
  // filled with something the API never sent. The role word ("Owner") has no
  // field behind it at all - /me sends role keys, which are forbidden here.
  const cardTitle = personName ?? businessName ?? 'Your account';
  const cardSubtitle = personName ? businessName : null;

  // The design's order (prototype 1294-1301). Recordings and Reports come first
  // because they answer "show me what happened"; Settings and Help are the
  // things you go looking for, not the things you arrive for.
  const candidateRows: Array<MoreRow | null> = [
    hasRecordings ? { icon: 'recordings', label: 'Recordings', to: 'Recordings' } : null,
    hasReports ? { icon: 'reports', label: 'Reports', to: 'Reports' } : null,
    hasNotifications ? { icon: 'alerts', label: 'Notifications', to: 'Notifications' } : null,
    { icon: 'settings', label: 'Settings', to: 'Settings' },
    { icon: 'help', label: 'Help & support', to: 'Help' },
  ];
  // Annotating candidateRows above (rather than this predicate) is what gives
  // the filter a param type and a return type built from the same MoreRow -
  // a predicate written straight on the array literal narrows to a union of
  // literal 'to' values that the inferred element type never had, and TS
  // rejects the predicate as not assignable to its own parameter.
  const rows = candidateRows.filter((row): row is MoreRow => row !== null);

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${cardTitle}. Switch business.`}
        onPress={() => setSwitcherOpen(true)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.sm,
          padding: theme.spacing.md,
          borderRadius: theme.radius.lg,
          borderWidth: 1,
          borderColor: theme.color.border,
          backgroundColor: theme.color.surface,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <Avatar name={cardTitle} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            numberOfLines={1}
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.section,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
            }}
          >
            {cardTitle}
          </Text>
          {cardSubtitle ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                fontFamily: theme.fontFamily.regular,
              }}
            >
              {cardSubtitle}
            </Text>
          ) : null}
        </View>
        {/* "Switch" is furniture (a label for the row's action), not the
            content the owner came to read - so it gets a font-scale cap and
            can shrink/truncate under Android's largest text setting rather
            than pushing the person's or business's name (the actual content,
            left uncapped above) down to two or three letters. */}
        <Text
          maxFontSizeMultiplier={1.6}
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: theme.color.primary,
            fontSize: theme.fontSize.label,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          Switch
        </Text>
        {/* Design's own stroked chevron (icons.ts `forward`), not Material's
            filled triangle - the row below draws SettingRow's chevron the
            same way, so the two chevrons on this screen match instead of
            reading as two different icon systems. */}
        <Icon color={theme.color.primary} name="forward" size={18} />
      </Pressable>

      <View
        style={{
          borderRadius: theme.radius.lg,
          borderWidth: 1,
          borderColor: theme.color.border,
          backgroundColor: theme.color.surface,
          overflow: 'hidden',
        }}
      >
        {rows.map((row, index) => (
          <View
            key={row.to}
            style={
              index === rows.length - 1
                ? undefined
                : { borderBottomWidth: 1, borderBottomColor: theme.color.border }
            }
          >
            <SettingRow
              icon={row.icon}
              label={row.label}
              onPress={() => navigation.navigate(row.to)}
            />
          </View>
        ))}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sign out"
        onPress={confirmSignOut}
        style={({ pressed }) => ({
          minHeight: theme.touch.minimum + 6,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: theme.radius.md,
          backgroundColor: theme.color.dangerSoft,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <Text
          style={{
            color: theme.color.danger,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          Sign out
        </Text>
      </Pressable>

      <Text
        style={{
          color: theme.color.text3,
          fontSize: theme.fontSize.caption,
          fontFamily: theme.fontFamily.regular,
          textAlign: 'center',
        }}
      >
        {APP_BUILD_LABEL}
      </Text>

      <WorkspaceSwitcherSheet
        activeTenantId={services.activeWorkspaceId}
        isFingerprintEnrolled={() => services.biometric.isEnabledOrAssumed()}
        onClose={() => setSwitcherOpen(false)}
        onSelectWorkspace={services.onSelectWorkspace}
        // This sheet already asks "Yes, sign out" / "Stay signed in" in
        // place - wiring confirmSignOut here would pop this screen's own
        // Alert.alert on top of a confirmation the owner just answered.
        onSignOut={services.onSignOut}
        onSwitchAccount={services.onOpenAccount}
        visible={switcherOpen}
        workspaces={services.workspaces}
      />
    </ScrollView>
  );
}
