import React, { type ComponentProps } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useSelectedScope } from '../src/providers/ScopeProvider';
import {
  ActionButton,
  ContentScreen,
  OutlinedCard,
  ScreenHeader,
  StatusBadge,
  VeyvizText,
  colors,
  dimensions,
  spacing,
} from '../src/ui';
import {
  clearMobileApplicationCache,
  purgeMobilePrivateState,
} from '../src/features/session/sessionPurge';
import { approvedExternalUrl, buildInformation } from '../src/features/settings/settingsPolicy';

type IconName = ComponentProps<typeof MaterialIcons>['name'];

export default function SettingsScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [busy, setBusy] = React.useState<'cache' | 'logout'>();
  const [status, setStatus] = React.useState<string>();

  if (session.status === 'signed-out') return <Redirect href="/tenant" />;
  if (session.status !== 'authenticated') {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  const selectedSite = scope.sites.find((site) => site.id === scope.siteId);
  const privacyUrl = approvedExternalUrl(process.env.EXPO_PUBLIC_PRIVACY_URL);
  const supportUrl = approvedExternalUrl(process.env.EXPO_PUBLIC_SUPPORT_URL);
  const build = buildInformation(
    Application.nativeApplicationVersion ?? Constants.expoConfig?.version,
    Application.nativeBuildVersion,
  );

  const clearCache = async () => {
    setBusy('cache');
    setStatus(undefined);
    try {
      const result = await clearMobileApplicationCache();
      setStatus(
        result.complete
          ? 'Saved data on this device was cleared.'
          : 'Some saved data could not be cleared. Sign out before leaving the device unattended.',
      );
    } finally {
      setBusy(undefined);
    }
  };

  const signOut = async () => {
    setBusy('logout');
    await purgeMobilePrivateState();
    await session.signOut();
    router.replace('/tenant');
  };

  const confirmSignOut = () => {
    Alert.alert(
      'Sign out?',
      'This removes this account and its private saved media from this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
      ],
    );
  };

  return (
    <ContentScreen>
      <ScreenHeader
        onBack={() => router.back()}
        subtitle="OPERATOR CONFIGURATION AND PREFERENCES"
        title="Settings"
      />
      <ScrollView contentContainerStyle={styles.content} style={styles.container}>
        <Section icon="person" title="Account">
          <InfoRow icon="verified-user" label="Status" value="Signed in" valueTone="success" />
          {/* Which workspace this device is signed in to. The session carries no
              display name or email, so the workspace is the only identity we can
              honestly show — and it is the one that matters on a device that is
              handed between tenants. */}
          {session.session.tenantId?.trim() ? (
            <InfoRow icon="badge" label="Workspace" value={session.session.tenantId.trim()} />
          ) : null}
          {selectedSite?.name?.trim() ? (
            <InfoRow icon="apartment" label="Selected site" value={selectedSite.name.trim()} />
          ) : null}
        </Section>

        <Section icon="notifications" title="Notifications">
          <ActionRow
            icon="inbox"
            label="Open notifications"
            onPress={() => router.push('/notifications')}
          />
        </Section>

        <Section icon="shield" title="Privacy and storage">
          <ActionRow
            disabled={Boolean(busy)}
            icon="delete-sweep"
            label={busy === 'cache' ? 'Clearing saved data…' : 'Clear saved data on this device'}
            onPress={() => void clearCache()}
          />
          {privacyUrl ? (
            <ActionRow
              icon="policy"
              label="Privacy policy"
              onPress={() => void Linking.openURL(privacyUrl)}
              trailingIcon="open-in-new"
            />
          ) : null}
        </Section>

        {supportUrl ? (
          <Section icon="support-agent" title="Support">
            <ActionRow
              icon="mail-outline"
              label="Contact support"
              onPress={() => void Linking.openURL(supportUrl)}
              trailingIcon="open-in-new"
            />
          </Section>
        ) : null}

        <Section icon="info-outline" title="Application">
          <InfoRow icon="tag" label="Version" value={build.version} />
          <InfoRow icon="build" label="Build" value={build.build} />
          <InfoRow icon="dark-mode" label="Theme" value="Dark" />
        </Section>

        {status ? (
          <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.statusRow}>
            <MaterialIcons color={colors.primaryContainer} name="info-outline" size={16} />
            <VeyvizText style={styles.statusText} tone="secondary">
              {status}
            </VeyvizText>
          </View>
        ) : null}

        <View style={styles.signOut}>
          <ActionButton
            disabled={Boolean(busy)}
            icon="logout"
            label={busy === 'logout' ? 'Signing out…' : 'Sign out'}
            loading={busy === 'logout'}
            onPress={confirmSignOut}
            variant="danger"
          />
        </View>
      </ScrollView>
    </ContentScreen>
  );
}

function Section({
  children,
  icon,
  title,
}: {
  children: React.ReactNode;
  icon: IconName;
  title: string;
}) {
  return (
    <OutlinedCard style={styles.card}>
      <View style={styles.cardHeader}>
        <MaterialIcons color={colors.primaryContainer} name={icon} size={18} />
        <VeyvizText accessibilityRole="header" variant="subtitle">
          {title}
        </VeyvizText>
      </View>
      {children}
    </OutlinedCard>
  );
}

function InfoRow({
  icon,
  label,
  value,
  valueTone,
}: {
  icon: IconName;
  label: string;
  value: string;
  valueTone?: 'success';
}) {
  return (
    <View style={styles.row}>
      <MaterialIcons color={colors.textSecondary} name={icon} size={18} />
      <VeyvizText style={styles.rowLabel} variant="bodyLarge">
        {label}
      </VeyvizText>
      {valueTone ? (
        <StatusBadge label={value} tone={valueTone} />
      ) : (
        <VeyvizText numberOfLines={2} style={styles.rowValue} tone="secondary" variant="label">
          {value}
        </VeyvizText>
      )}
    </View>
  );
}

function ActionRow({
  disabled,
  icon,
  label,
  onPress,
  trailingIcon = 'chevron-right',
}: {
  disabled?: boolean;
  icon: IconName;
  label: string;
  onPress(): void;
  trailingIcon?: IconName;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <MaterialIcons color={colors.textSecondary} name={icon} size={18} />
      <VeyvizText style={styles.rowLabel} variant="bodyLarge">
        {label}
      </VeyvizText>
      <MaterialIcons color={colors.primaryContainer} name={trailingIcon} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  content: { gap: spacing.md, padding: spacing.md, paddingBottom: spacing.xl },
  centered: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    justifyContent: 'center',
  },
  card: { padding: 0 },
  cardHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  row: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  rowLabel: { flex: 1 },
  rowValue: { flexShrink: 1, textAlign: 'right' },
  pressed: { backgroundColor: colors.surfaceContainerHigh },
  disabled: { opacity: 0.3 },
  statusRow: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.xs },
  statusText: { flex: 1 },
  signOut: { paddingTop: spacing.sm },
});
