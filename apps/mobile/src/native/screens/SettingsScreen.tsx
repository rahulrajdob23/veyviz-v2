import React, { useState } from 'react';
import { Pressable, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';

import { ActionButton, ConfirmationDialog, MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import {
  AdditionalScreenLayout,
  ScreenCard,
  ScreenRow,
  ScreenSectionTitle,
} from './AdditionalScreenPrimitives';

export type MobileSettingsPreferences = {
  criticalAlerts: boolean;
  systemUpdates: boolean;
  lnprHits: boolean;
  defaultCameraQuality: 'sd';
  autoStartLive: boolean;
  backgroundPush: boolean;
};

export type MobileSettingsSession = {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly current?: boolean;
};

export type MobileSettingsSecurityCapabilities = {
  readonly mfa?: 'enabled' | 'disabled';
  readonly biometricUnlock?: 'enabled' | 'disabled';
  readonly passwordManagement?: boolean;
};

export type SettingsSection =
  | 'home'
  | 'profile'
  | 'notifications'
  | 'camera'
  | 'sessions'
  | 'security'
  | 'cache'
  | 'privacy'
  | 'help';

export type SettingsConfirmation = 'sign-out' | 'sign-out-others' | 'sign-out-all' | 'clear-cache';

export interface SettingsScreenProps {
  readonly tenantLabel: string;
  readonly principalType: string;
  readonly roles: readonly string[];
  readonly permissionCount: number;
  readonly siteLabel: string;
  readonly deviceLabel: string;
  readonly preferences: MobileSettingsPreferences;
  readonly pushAvailable: boolean;
  readonly notificationCategoryControlsAvailable?: boolean;
  readonly liveAutoplayPreferenceAvailable?: boolean;
  readonly sessions?: readonly MobileSettingsSession[];
  readonly securityCapabilities?: MobileSettingsSecurityCapabilities;
  readonly appVersionLabel?: string;
  readonly onHelp?: () => void;
  readonly onManageSecurity?: () => void;
  readonly busy?: boolean;
  readonly section: SettingsSection;
  readonly onSectionChange: (section: SettingsSection) => void;
  readonly onBack: () => void;
  readonly onChangeSite?: () => void;
  readonly onUpdatePreferences: (preferences: MobileSettingsPreferences) => void;
  readonly onClearCache: () => void;
  readonly onSignOutOthers: () => void;
  readonly onSignOut: () => void;
  readonly onSignOutAll: () => void;
  readonly onPrivacy: () => void;
}

export function SettingsScreen(props: SettingsScreenProps) {
  const [confirmation, setConfirmation] = useState<SettingsConfirmation | null>(null);
  const { width } = useWindowDimensions();
  const tablet = width >= 768;
  const section = props.section;
  const back = section === 'home' ? props.onBack : () => props.onSectionChange('home');
  const title = sectionTitle(section);
  const contract = confirmation ? confirmationContract(confirmation) : null;
  const confirm = () => {
    if (!confirmation) return;
    const action = {
      'sign-out': props.onSignOut,
      'sign-out-others': props.onSignOutOthers,
      'sign-out-all': props.onSignOutAll,
      'clear-cache': props.onClearCache,
    } satisfies Record<SettingsConfirmation, () => void>;
    const selectedAction = action[confirmation];
    setConfirmation(null);
    selectedAction();
  };
  const home = (
    <SettingsHome props={props} open={props.onSectionChange} confirm={setConfirmation} />
  );
  const detail = settingsSectionContent(props, section, setConfirmation);
  return (
    <>
      <AdditionalScreenLayout
        title={tablet ? 'Settings' : title}
        subtitle={section === 'home' ? 'Operator configuration & preferences' : props.tenantLabel}
        onBack={tablet ? props.onBack : back}
        contentStyle={tablet ? styles.tabletContent : undefined}
      >
        {tablet ? (
          <View style={styles.tabletColumns} testID="settings.tablet-layout">
            <View style={styles.tabletNavigation}>{home}</View>
            <View style={styles.tabletDetail}>
              {section === 'home' ? <SettingsOverview props={props} /> : detail}
            </View>
          </View>
        ) : section === 'home' ? (
          home
        ) : (
          detail
        )}
      </AdditionalScreenLayout>
      <ConfirmationDialog
        busy={props.busy}
        confirmLabel={contract?.confirmLabel ?? 'Confirm'}
        destructive
        message={contract?.message ?? ''}
        onCancel={() => setConfirmation(null)}
        onConfirm={confirm}
        title={contract?.title ?? ''}
        visible={Boolean(contract)}
      />
    </>
  );
}

function settingsSectionContent(
  props: SettingsScreenProps,
  section: SettingsSection,
  confirm: (confirmation: SettingsConfirmation) => void,
) {
  if (section === 'profile') return <ProfileSettings props={props} />;
  if (section === 'notifications') return <NotificationSettings props={props} />;
  if (section === 'camera') return <CameraSettings props={props} />;
  if (section === 'sessions') return <SessionSettings props={props} confirm={confirm} />;
  if (section === 'security') return <SecuritySettings props={props} />;
  if (section === 'cache') return <CacheSettings props={props} confirm={confirm} />;
  if (section === 'privacy') return <PrivacySettings props={props} />;
  if (section === 'help') return <HelpSettings props={props} />;
  return null;
}
function SettingsHome({
  props,
  open,
  confirm,
}: {
  props: SettingsScreenProps;
  open: (section: SettingsSection) => void;
  confirm: (confirmation: SettingsConfirmation) => void;
}) {
  return (
    <>
      <ScreenCard>
        <ScreenSectionTitle title="Account" icon="person" />
        <ScreenRow
          icon="badge"
          title="Profile"
          subtitle={props.tenantLabel}
          onPress={() => open('profile')}
        />
        {props.onChangeSite ? (
          <ScreenRow
            icon="corporate-fare"
            title="Site access"
            subtitle={props.siteLabel}
            onPress={props.onChangeSite}
          />
        ) : null}
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="Preferences" icon="tune" />
        <ScreenRow
          icon="notifications-none"
          title="Notifications"
          subtitle={
            props.pushAvailable
              ? 'Background and in-app notification options'
              : 'In-app notification history available'
          }
          onPress={() => open('notifications')}
        />
        <ScreenRow
          icon="video-settings"
          title="Camera defaults"
          subtitle="Adaptive SD mobile playback"
          onPress={() => open('camera')}
        />
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="Security" icon="shield" />
        <ScreenRow
          icon="devices"
          title="Active sessions"
          subtitle="Manage other signed-in sessions"
          onPress={() => open('sessions')}
        />
        <ScreenRow
          icon="security"
          title="Security settings"
          subtitle="Session and account protection"
          onPress={() => open('security')}
        />
        <ScreenRow
          icon="cached"
          title="Local cache"
          subtitle="Clear tenant-scoped metadata and protected media"
          onPress={() => open('cache')}
        />
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="Legal" icon="policy" />
        <ScreenRow
          icon="privacy-tip"
          title="Privacy policy"
          subtitle="How Veyviz protects operational data"
          onPress={() => open('privacy')}
        />
        <ScreenRow
          icon="help-outline"
          title="Help & support"
          subtitle={
            props.onHelp
              ? 'Support and application information'
              : 'Application information; support is unavailable'
          }
          onPress={() => open('help')}
        />
      </ScreenCard>
      <Pressable
        accessibilityLabel="Sign out of this device"
        accessibilityRole="button"
        accessibilityState={{ busy: props.busy, disabled: props.busy }}
        disabled={props.busy}
        onPress={() => confirm('sign-out')}
        style={({ pressed }) => [styles.signOut, pressed && styles.pressed]}
      >
        <MaterialIcon name="logout" size={22} tone="error" />
        <VeyvizText variant="bodyLg" color="error" weight="700">
          Sign out
        </VeyvizText>
      </Pressable>
    </>
  );
}

function SettingsOverview({ props }: { props: SettingsScreenProps }) {
  return (
    <>
      <ScreenCard accent="primary">
        <ScreenSectionTitle title="Current workspace" icon="corporate-fare" />
        <KeyValue label="Workspace" value={props.tenantLabel} />
        <KeyValue label="Current site" value={props.siteLabel} />
        <KeyValue label="Device" value={props.deviceLabel} />
      </ScreenCard>
      <CapabilityNotice message="Choose a settings category from the navigation pane. Only capabilities available to this account and build are interactive." />
    </>
  );
}

function ProfileSettings({ props }: { props: SettingsScreenProps }) {
  return (
    <>
      <ScreenCard accent="primary">
        <ScreenSectionTitle title="Authenticated profile" icon="badge" />
        <KeyValue label="Workspace" value={props.tenantLabel} />
        <KeyValue label="Principal" value={props.principalType} />
        <KeyValue
          label="Roles"
          value={props.roles.length ? props.roles.join(', ') : 'No roles returned'}
        />
        <KeyValue label="Permissions" value={`${props.permissionCount} effective`} />
        <KeyValue label="Current site" value={props.siteLabel} />
        <KeyValue label="Device" value={props.deviceLabel} />
      </ScreenCard>
      <ScreenCard>
        <VeyvizText color="textSecondary">
          Identity and access are read from the authenticated server session. This device does not
          decode access tokens to invent profile fields.
        </VeyvizText>
      </ScreenCard>
    </>
  );
}

function NotificationSettings({ props }: { props: SettingsScreenProps }) {
  const update = (
    key: keyof Pick<
      MobileSettingsPreferences,
      'criticalAlerts' | 'systemUpdates' | 'lnprHits' | 'backgroundPush'
    >,
    value: boolean,
  ) => {
    props.onUpdatePreferences({ ...props.preferences, [key]: value });
  };
  return (
    <>
      {props.notificationCategoryControlsAvailable ? (
        <ScreenCard>
          <ScreenSectionTitle title="Notification categories" icon="notifications-none" />
          <VeyvizText color="textSecondary">
            These choices affect notification delivery. Security history remains available in the
            notification center.
          </VeyvizText>
          <ToggleRow
            label="Critical alerts"
            value={props.preferences.criticalAlerts}
            disabled={props.busy}
            onValueChange={(value) => update('criticalAlerts', value)}
          />
          <ToggleRow
            label="System updates"
            value={props.preferences.systemUpdates}
            disabled={props.busy}
            onValueChange={(value) => update('systemUpdates', value)}
          />
          <ToggleRow
            label="LNPR hits"
            value={props.preferences.lnprHits}
            disabled={props.busy}
            onValueChange={(value) => update('lnprHits', value)}
          />
        </ScreenCard>
      ) : (
        <CapabilityNotice message="Notification category controls are unavailable. In-app notification history remains complete and is not hidden by a device-only preference." />
      )}
      <ScreenCard accent={props.pushAvailable ? 'success' : 'warning'}>
        <ScreenSectionTitle title="Background notifications" icon="notification-important" />
        <VeyvizText color="textPrimary" weight="600">
          {props.pushAvailable ? 'Available on this device' : 'Unavailable in this build'}
        </VeyvizText>
        <VeyvizText color="textSecondary">
          {props.pushAvailable
            ? 'Allow this device to receive background notifications when the application is not open.'
            : 'In-app notification history remains available while you use Veyviz.'}
        </VeyvizText>
        {props.pushAvailable ? (
          <ToggleRow
            label="Background notifications"
            value={props.preferences.backgroundPush}
            disabled={props.busy}
            onValueChange={(value) => update('backgroundPush', value)}
          />
        ) : null}
      </ScreenCard>
    </>
  );
}
function CameraSettings({ props }: { props: SettingsScreenProps }) {
  return (
    <>
      <ScreenCard>
        <ScreenSectionTitle title="Mobile playback" icon="video-settings" />
        <KeyValue label="Default preview quality" value="Adaptive SD" />
        {props.liveAutoplayPreferenceAvailable ? (
          <ToggleRow
            label="Auto-play visible live previews"
            value={props.preferences.autoStartLive}
            disabled={props.busy}
            onValueChange={(autoStartLive) =>
              props.onUpdatePreferences({ ...props.preferences, autoStartLive })
            }
          />
        ) : null}
      </ScreenCard>
      {props.liveAutoplayPreferenceAvailable ? (
        <ScreenCard>
          <VeyvizText color="textSecondary">
            Visible previews use bounded adaptive playback. Full-screen quality remains permission
            checked.
          </VeyvizText>
        </ScreenCard>
      ) : (
        <CapabilityNotice message="Live preview preferences are unavailable. Veyviz uses bounded adaptive SD playback for visible camera cards." />
      )}
    </>
  );
}
function SessionSettings({
  props,
  confirm,
}: {
  props: SettingsScreenProps;
  confirm: (confirmation: SettingsConfirmation) => void;
}) {
  const otherSessions = props.sessions?.filter((row) => !row.current);
  return (
    <>
      <ScreenCard accent="success">
        <ScreenSectionTitle title="Current device" icon="smartphone" />
        <VeyvizText color="textPrimary" weight="600">
          {props.deviceLabel}
        </VeyvizText>
        <VeyvizText color="textSecondary">Authenticated in {props.tenantLabel}</VeyvizText>
      </ScreenCard>
      {props.sessions === undefined ? (
        <CapabilityNotice message="A detailed active-session list is unavailable. You can still securely sign out other sessions or all sessions." />
      ) : otherSessions?.length ? (
        <ScreenCard>
          <ScreenSectionTitle title="Other active sessions" icon="devices" />
          {otherSessions.map((row) => (
            <ScreenRow
              key={row.id}
              icon="devices"
              title={row.label}
              subtitle={row.detail || 'Active session'}
            />
          ))}
        </ScreenCard>
      ) : (
        <CapabilityNotice
          message="No other active sessions were returned for this account."
          tone="success"
        />
      )}
      <ActionButton
        label="Sign out other sessions"
        variant="secondary"
        fullWidth
        loading={props.busy}
        onPress={() => confirm('sign-out-others')}
        leadingIcon={<MaterialIcon name="devices" tone="primary" />}
      />
      <ActionButton
        label="Sign out all sessions"
        variant="danger"
        fullWidth
        loading={props.busy}
        onPress={() => confirm('sign-out-all')}
        leadingIcon={<MaterialIcon name="logout" tone="surfaceContainerLowest" />}
      />
    </>
  );
}
function SecuritySettings({ props }: { props: SettingsScreenProps }) {
  const capabilities = props.securityCapabilities;
  return (
    <>
      <ScreenCard>
        <ScreenSectionTitle title="Session protection" icon="security" />
        <KeyValue label="Session storage" value="Platform protected" />
        <KeyValue label="Workspace binding" value={props.tenantLabel} />
        <KeyValue label="Server authorization" value={`${props.permissionCount} permissions`} />
      </ScreenCard>
      {capabilities ? (
        <ScreenCard>
          <ScreenSectionTitle title="Account security capabilities" icon="verified-user" />
          <KeyValue
            label="Multi-factor authentication"
            value={capabilities.mfa ? titleCaseCapability(capabilities.mfa) : 'Unavailable'}
          />
          <KeyValue
            label="Biometric unlock"
            value={
              capabilities.biometricUnlock
                ? titleCaseCapability(capabilities.biometricUnlock)
                : 'Unavailable'
            }
          />
          <KeyValue
            label="Password management"
            value={capabilities.passwordManagement ? 'Available' : 'Unavailable'}
          />
          {props.onManageSecurity ? (
            <ActionButton
              label="Manage account security"
              variant="secondary"
              fullWidth
              onPress={props.onManageSecurity}
            />
          ) : null}
        </ScreenCard>
      ) : (
        <CapabilityNotice message="Account security controls are managed by the identity provider and are unavailable in this build. No MFA, password, or biometric state is inferred on this device." />
      )}
    </>
  );
}
function CacheSettings({
  props,
  confirm,
}: {
  props: SettingsScreenProps;
  confirm: (confirmation: SettingsConfirmation) => void;
}) {
  return (
    <>
      <ScreenCard accent="warning">
        <ScreenSectionTitle title="Clear local cache" icon="delete-sweep" />
        <VeyvizText color="textSecondary">
          Removes cached site metadata for this workspace and protected temporary media for this
          application. Your preferences and server records are not deleted.
        </VeyvizText>
      </ScreenCard>
      <ActionButton
        label="Clear local cache"
        variant="danger"
        fullWidth
        loading={props.busy}
        onPress={() => confirm('clear-cache')}
        leadingIcon={<MaterialIcon name="delete" tone="surfaceContainerLowest" />}
      />
    </>
  );
}

function PrivacySettings({ props }: { props: SettingsScreenProps }) {
  return (
    <>
      <ScreenCard accent="primary">
        <ScreenSectionTitle title="Privacy & data" icon="privacy-tip" />
        <VeyvizText color="textSecondary">
          Veyviz protects authenticated operational data, media, and audit context. The current
          policy is opened from the authoritative product page so legal terms are not invented or
          allowed to become stale in the application.
        </VeyvizText>
      </ScreenCard>
      <ActionButton
        label="Open current privacy policy"
        variant="secondary"
        fullWidth
        onPress={props.onPrivacy}
        leadingIcon={<MaterialIcon name="open-in-new" tone="primary" />}
      />
    </>
  );
}

function HelpSettings({ props }: { props: SettingsScreenProps }) {
  return (
    <>
      <ScreenCard accent="primary">
        <ScreenSectionTitle title="Veyviz mobile" icon="shield" />
        <KeyValue
          label="Application version"
          value={props.appVersionLabel || 'Version unavailable'}
        />
        <KeyValue label="Workspace" value={props.tenantLabel} />
        <KeyValue label="Device" value={props.deviceLabel} />
      </ScreenCard>
      {props.onHelp ? (
        <ActionButton
          label="Open help & support"
          variant="secondary"
          fullWidth
          onPress={props.onHelp}
          leadingIcon={<MaterialIcon name="support-agent" tone="primary" />}
        />
      ) : (
        <CapabilityNotice message="Support contact and diagnostic upload are unavailable in this build. No device diagnostics are collected or uploaded from this screen." />
      )}
      <ActionButton
        label="Open privacy policy"
        variant="ghost"
        fullWidth
        onPress={props.onPrivacy}
      />
    </>
  );
}

function CapabilityNotice(props: { message: string; tone?: 'warning' | 'success' }) {
  return (
    <ScreenCard accent={props.tone ?? 'warning'}>
      <View accessible accessibilityLabel={props.message} style={styles.capabilityNotice}>
        <MaterialIcon
          name={props.tone === 'success' ? 'check-circle' : 'info'}
          tone={props.tone === 'success' ? 'success' : 'warning'}
        />
        <VeyvizText color="textSecondary" style={styles.capabilityCopy}>
          {props.message}
        </VeyvizText>
      </View>
    </ScreenCard>
  );
}

function titleCaseCapability(value: 'enabled' | 'disabled') {
  return value === 'enabled' ? 'Enabled' : 'Disabled';
}

function ToggleRow(props: {
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="switch"
      accessibilityState={{ checked: props.value, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={() => props.onValueChange(!props.value)}
      style={({ pressed }) => [styles.toggleRow, pressed && !props.disabled && styles.pressed]}
    >
      <VeyvizText color="textPrimary" style={styles.toggleLabel}>
        {props.label}
      </VeyvizText>
      <View
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.switchTarget}
      >
        <Switch
          accessible={false}
          disabled={props.disabled}
          thumbColor={colors.textPrimary}
          trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }}
          value={props.value}
        />
      </View>
    </Pressable>
  );
}
function KeyValue(props: { label: string; value: string }) {
  return (
    <View style={styles.keyValue}>
      <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
        {props.label}
      </VeyvizText>
      <VeyvizText color="textPrimary" weight="600" style={styles.value}>
        {props.value}
      </VeyvizText>
    </View>
  );
}

function sectionTitle(section: SettingsSection) {
  return (
    {
      home: 'Settings',
      profile: 'Profile',
      notifications: 'Notification preferences',
      camera: 'Camera defaults',
      sessions: 'Active sessions',
      security: 'Security settings',
      cache: 'Local cache',
      privacy: 'Privacy & data',
      help: 'Help & support',
    } satisfies Record<SettingsSection, string>
  )[section];
}

function confirmationContract(confirmation: SettingsConfirmation) {
  return (
    {
      'sign-out': {
        title: 'Sign out of this device?',
        message:
          'Live streams will stop and protected session data on this device will be cleared.',
        confirmLabel: 'Sign out',
      },
      'sign-out-others': {
        title: 'Sign out other sessions?',
        message:
          'Every other signed-in device for your account will be signed out. This device stays signed in.',
        confirmLabel: 'Sign out others',
      },
      'sign-out-all': {
        title: 'Sign out all sessions?',
        message: 'All signed-in devices, including this one, will be signed out.',
        confirmLabel: 'Sign out all',
      },
      'clear-cache': {
        title: 'Clear local cache?',
        message:
          'Cached workspace metadata and protected temporary media will be removed from this device. Server records and preferences are not deleted.',
        confirmLabel: 'Clear cache',
      },
    } satisfies Record<
      SettingsConfirmation,
      { title: string; message: string; confirmLabel: string }
    >
  )[confirmation];
}

const styles = StyleSheet.create({
  signOut: {
    alignItems: 'center',
    borderColor: colors.critical,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minHeight: 52,
  },
  pressed: { opacity: 0.75 },
  tabletContent: { maxWidth: 1120 },
  tabletColumns: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackLg },
  tabletNavigation: { flexBasis: 360, flexGrow: 0, flexShrink: 1, gap: spacing.stackMd },
  tabletDetail: { flex: 1, gap: spacing.stackMd, minWidth: 0 },
  capabilityNotice: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
  },
  capabilityCopy: { flex: 1, minWidth: 0 },
  keyValue: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    gap: spacing.unit,
    paddingTop: spacing.stackSm,
  },
  value: { flexShrink: 1 },
  toggleRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    minHeight: 56,
    paddingTop: spacing.stackSm,
  },
  toggleLabel: { flex: 1, minWidth: 0 },
  switchTarget: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
  },
});
