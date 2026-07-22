import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useSelectedScope } from '../src/providers/ScopeProvider';
import {
  clearMobileApplicationCache,
  purgeMobilePrivateState,
} from '../src/features/session/sessionPurge';
import { approvedExternalUrl, buildInformation } from '../src/features/settings/settingsPolicy';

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
        <ActivityIndicator size="large" />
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
          ? 'Private cached data was cleared.'
          : 'Some cached data could not be cleared. Sign out before leaving the device unattended.',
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
      'This removes this account and its private cached media from this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
      ],
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.headerButton}
        >
          <Text style={styles.linkText}>Back</Text>
        </Pressable>
        <Text style={styles.title}>Settings</Text>
        <View style={styles.headerButton} />
      </View>

      <Section title="Account">
        <SettingRow label="Status" value="Signed in" />
        {selectedSite?.name?.trim() ? (
          <SettingRow label="Selected site" value={selectedSite.name.trim()} />
        ) : null}
      </Section>

      <Section title="Appearance">
        <SettingRow label="Theme" value="Dark" />
      </Section>

      <Section title="Notifications">
        <ActionRow label="Open notifications" onPress={() => router.push('/notifications')} />
      </Section>

      <Section title="Privacy and storage">
        <ActionRow
          label={busy === 'cache' ? 'Clearing private cache…' : 'Clear private cache'}
          disabled={Boolean(busy)}
          onPress={() => void clearCache()}
        />
        {privacyUrl ? (
          <ActionRow label="Privacy policy" onPress={() => void Linking.openURL(privacyUrl)} />
        ) : null}
      </Section>

      {supportUrl ? (
        <Section title="Support">
          <ActionRow label="Contact support" onPress={() => void Linking.openURL(supportUrl)} />
        </Section>
      ) : null}

      <Section title="Application">
        <SettingRow label="Version" value={build.version} />
        <SettingRow label="Build" value={build.build} />
      </Section>

      {status ? <Text style={styles.status}>{status}</Text> : null}
      <Pressable
        accessibilityRole="button"
        disabled={Boolean(busy)}
        onPress={confirmSignOut}
        style={styles.signOutButton}
      >
        <Text style={styles.signOutText}>{busy === 'logout' ? 'Signing out…' : 'Sign out'}</Text>
      </Pressable>
    </ScrollView>
  );
}

function Section({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function SettingRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text numberOfLines={2} style={styles.rowValue}>
        {value}
      </Text>
    </View>
  );
}

function ActionRow({
  disabled,
  label,
  onPress,
}: {
  disabled?: boolean;
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Text style={styles.actionLabel}>{label}</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#0b0e11', flex: 1 },
  content: { paddingBottom: 40 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  header: {
    alignItems: 'center',
    borderBottomColor: '#26303b',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 16,
  },
  headerButton: { minWidth: 64 },
  linkText: { color: '#69a9ff', fontWeight: '700' },
  title: { color: '#f8fafc', fontSize: 22, fontWeight: '700' },
  section: { gap: 8, marginTop: 22, paddingHorizontal: 16 },
  sectionTitle: { color: '#94a3b8', fontSize: 13, fontWeight: '700', textTransform: 'uppercase' },
  card: { backgroundColor: '#141a21', borderRadius: 12, overflow: 'hidden' },
  row: {
    alignItems: 'center',
    borderBottomColor: '#26303b',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 54,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowLabel: { color: '#f1f5f9', fontSize: 16 },
  rowValue: { color: '#94a3b8', flex: 1, marginLeft: 16, textAlign: 'right' },
  actionLabel: { color: '#f1f5f9', fontSize: 16, fontWeight: '600' },
  chevron: { color: '#94a3b8', fontSize: 26 },
  pressed: { backgroundColor: '#1d2733' },
  disabled: { opacity: 0.5 },
  status: { color: '#cbd5e1', marginHorizontal: 16, marginTop: 18 },
  signOutButton: {
    alignItems: 'center',
    borderColor: '#ef4444',
    borderRadius: 10,
    borderWidth: 1,
    margin: 16,
    marginTop: 28,
    padding: 14,
  },
  signOutText: { color: '#f87171', fontSize: 16, fontWeight: '700' },
});
