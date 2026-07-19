import { useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { borders, colors, dimensions, spacing } from '../theme';
import { BottomNavigation, type BottomNavigationItem } from './BottomNavigation';
import { MaterialIcon } from './MaterialIcon';
import { OperatorHeader } from './OperatorHeader';
import { VeyvizText } from './VeyvizText';

export type OperationalTab = 'Live' | 'Alerts' | 'Dashboard' | 'LNPR' | 'Recordings';

export interface OperationalNavigationProps {
  readonly selectedTab: OperationalTab;
  readonly onSelect: (tab: OperationalTab) => void;
}

export interface OperationalShellProps extends OperationalNavigationProps {
  readonly scopeLabel: string;
  readonly children: ReactNode;
  readonly onChangeScope: () => void;
  readonly onOpenFilters?: () => void;
  readonly onLogOut: () => void;
  readonly onOpenAnalytics?: () => void;
  readonly onOpenNotifications?: () => void;
  readonly notificationUnreadCount?: number;
  readonly onOpenSettings?: () => void;
}

const items: readonly BottomNavigationItem<OperationalTab>[] = [
  { key: 'Live', label: 'Live', icon: <MaterialIcon name="videocam" size={22} /> },
  { key: 'Alerts', label: 'Alerts', icon: <MaterialIcon name="warning-amber" size={22} /> },
  { key: 'Dashboard', label: 'Dashboard', icon: <MaterialIcon name="dashboard" size={22} /> },
  { key: 'LNPR', label: 'LNPR', icon: <MaterialIcon name="directions-car" size={22} /> },
  { key: 'Recordings', label: 'Recordings', icon: <MaterialIcon name="history" size={22} /> },
];

export function OperationalNavigation({ selectedTab, onSelect }: OperationalNavigationProps) {
  const { width } = useWindowDimensions();
  if (width < 768) {
    return <BottomNavigation items={items} selectedKey={selectedTab} onSelect={onSelect} />;
  }

  return (
    <View accessibilityRole="tablist" style={styles.rail}>
      <BottomNavigation
        items={items}
        selectedKey={selectedTab}
        onSelect={onSelect}
        style={styles.railNavigation}
      />
    </View>
  );
}

export function OperationalShell({
  scopeLabel,
  selectedTab,
  onSelect,
  onChangeScope,
  onOpenFilters,
  onLogOut,
  onOpenAnalytics,
  onOpenNotifications,
  notificationUnreadCount = 0,
  onOpenSettings,
  children,
}: OperationalShellProps) {
  const { width, height, fontScale } = useWindowDimensions();
  const tablet = width >= 768;
  const compactActions = width < 520 || fontScale >= 1.3;
  const compactDialog = width < 420 || fontScale >= 1.3;
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => subscription.remove();
  }, []);
  return (
    <View style={styles.shell}>
      <OperatorHeader
        title={scopeLabel}
        leading={
          <Pressable
            accessibilityLabel="Change site"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onChangeScope}
            style={styles.headerAction}
          >
            <MaterialIcon name="grid-view" size={22} tone="primary" />
          </Pressable>
        }
        actions={
          <View style={styles.headerActions}>
            {onOpenAnalytics ? (
              <Pressable
                accessibilityLabel="Open analytics"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onOpenAnalytics}
                style={styles.headerAction}
              >
                <MaterialIcon name="analytics" size={22} tone="textSecondary" />
              </Pressable>
            ) : null}
            {onOpenNotifications ? (
              <Pressable
                accessibilityLabel={
                  notificationUnreadCount > 0
                    ? `Open notifications, ${notificationUnreadCount} unread`
                    : 'Open notifications'
                }
                accessibilityRole="button"
                hitSlop={8}
                onPress={onOpenNotifications}
                style={styles.headerAction}
              >
                <View style={styles.notificationIcon}>
                  <MaterialIcon name="notifications-none" size={22} tone="textSecondary" />
                  {notificationUnreadCount > 0 ? (
                    <View
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      style={styles.notificationBadge}
                    >
                      <VeyvizText
                        color="surfaceContainerLowest"
                        style={styles.notificationBadgeText}
                        weight="700"
                      >
                        {notificationUnreadCount > 99 ? '99+' : notificationUnreadCount}
                      </VeyvizText>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            ) : null}
            {!compactActions && onOpenSettings ? (
              <Pressable
                accessibilityLabel="Open settings"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onOpenSettings}
                style={styles.headerAction}
              >
                <MaterialIcon name="settings" size={22} tone="textSecondary" />
              </Pressable>
            ) : null}
            {onOpenFilters ? (
              <Pressable
                accessibilityLabel={`Filter ${selectedTab}`}
                accessibilityRole="button"
                hitSlop={8}
                onPress={onOpenFilters}
                style={styles.headerAction}
              >
                <MaterialIcon name="filter-list" size={22} tone="textSecondary" />
              </Pressable>
            ) : null}
            {!compactActions ? (
              <Pressable
                accessibilityLabel="Log out"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setConfirmingLogout(true)}
                style={styles.headerAction}
              >
                <MaterialIcon name="logout" size={21} tone="textSecondary" />
              </Pressable>
            ) : (
              <Pressable
                accessibilityLabel="More actions"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setMoreOpen(true)}
                style={styles.headerAction}
              >
                <MaterialIcon name="more-vert" size={22} tone="textSecondary" />
              </Pressable>
            )}
          </View>
        }
      />
      <View style={styles.body}>
        {tablet ? <OperationalNavigation selectedTab={selectedTab} onSelect={onSelect} /> : null}
        <View style={styles.content}>{children}</View>
      </View>
      {!tablet ? <OperationalNavigation selectedTab={selectedTab} onSelect={onSelect} /> : null}
      <Modal
        animationType={reduceMotion ? 'none' : 'slide'}
        onRequestClose={() => setMoreOpen(false)}
        transparent
        visible={moreOpen}
      >
        <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.moreBackdrop}>
          <Pressable
            accessibilityLabel="Close more actions"
            accessibilityRole="button"
            onPress={() => setMoreOpen(false)}
            style={styles.moreDismiss}
          />
          <View accessibilityRole="menu" accessibilityViewIsModal style={styles.moreSheet}>
            <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700">
              More actions
            </VeyvizText>
            {onOpenSettings ? (
              <Pressable
                accessibilityRole="menuitem"
                onPress={() => {
                  setMoreOpen(false);
                  onOpenSettings();
                }}
                style={styles.moreAction}
              >
                <MaterialIcon name="settings" size={22} tone="textSecondary" />
                <VeyvizText color="textPrimary">Settings</VeyvizText>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="menuitem"
              onPress={() => {
                setMoreOpen(false);
                setConfirmingLogout(true);
              }}
              style={styles.moreAction}
            >
              <MaterialIcon name="logout" size={22} tone="critical" />
              <VeyvizText color="error">Log out</VeyvizText>
            </Pressable>
          </View>
        </SafeAreaView>
      </Modal>
      <Modal
        animationType={reduceMotion ? 'none' : 'fade'}
        onRequestClose={() => setConfirmingLogout(false)}
        transparent
        visible={confirmingLogout}
      >
        <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.modalBackdrop}>
          <ScrollView
            accessibilityViewIsModal
            style={{ maxHeight: Math.max(280, height - spacing.gutterMobile * 2), width: '100%' }}
            contentContainerStyle={styles.confirmationScroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            <View accessibilityRole="alert" style={styles.confirmationSheet}>
              <View style={styles.criticalAccent} />
              <View style={styles.confirmationIcon}>
                <MaterialIcon name="logout" size={28} tone="critical" />
              </View>
              <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700">
                Sign out of this device?
              </VeyvizText>
              <VeyvizText variant="bodyLg" color="onSurfaceVariant">
                You will be disconnected from this workspace. Sign in again to resume monitoring
                operations.
              </VeyvizText>
              <View
                style={[
                  styles.confirmationActions,
                  compactDialog && styles.confirmationActionsCompact,
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmingLogout(false)}
                  style={({ pressed }) => [styles.cancelAction, pressed && styles.pressed]}
                >
                  <VeyvizText variant="headlineMd" color="primary" weight="600">
                    Cancel
                  </VeyvizText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setConfirmingLogout(false);
                    onLogOut();
                  }}
                  style={({ pressed }) => [styles.logoutAction, pressed && styles.pressed]}
                >
                  <VeyvizText variant="headlineMd" color="surfaceContainerLowest" weight="700">
                    Sign out
                  </VeyvizText>
                </Pressable>
              </View>
              <View style={styles.securityNote}>
                <MaterialIcon name="security" size={17} tone="textSecondary" />
                <VeyvizText variant="monoLabelSm" color="textSecondary" style={styles.securityText}>
                  Local tokens and protected cached media will be cleared.
                </VeyvizText>
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    overflow: 'hidden',
    width: '100%',
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
    overflow: 'hidden',
    width: '100%',
  },
  content: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  headerAction: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  notificationIcon: { alignItems: 'center', justifyContent: 'center' },
  notificationBadge: {
    alignItems: 'center',
    backgroundColor: colors.critical,
    borderColor: colors.surfaceContainerLowest,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 16,
    minWidth: 16,
    paddingHorizontal: 3,
    position: 'absolute',
    right: -9,
    top: -8,
  },
  notificationBadgeText: { fontSize: 9, lineHeight: 11 },
  rail: {
    backgroundColor: colors.surfaceContainer,
    borderRightColor: colors.borderMuted,
    borderRightWidth: borders.hairline,
    height: '100%',
    width: 72,
  },
  railNavigation: {
    borderTopWidth: 0,
    flexDirection: 'column',
    height: 'auto',
    paddingHorizontal: 0,
    paddingTop: spacing.stackSm,
    width: 72,
  },
  moreBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(11, 14, 17, 0.58)' },
  moreDismiss: { flex: 1 },
  moreSheet: {
    backgroundColor: colors.surfaceContainer,
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    gap: spacing.stackSm,
    maxHeight: '80%',
    padding: spacing.stackLg,
  },
  moreAction: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackMd,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.gutterMobile,
    backgroundColor: 'rgba(11, 14, 17, 0.88)',
  },
  confirmationScroll: { flexGrow: 1, justifyContent: 'center', width: '100%' },
  confirmationSheet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 440,
    overflow: 'hidden',
    gap: spacing.stackMd,
    padding: spacing.stackLg,
    borderWidth: borders.hairline,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
  },
  criticalAccent: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: colors.critical,
  },
  confirmationIcon: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: borders.hairline,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerHighest,
  },
  confirmationActions: { flexDirection: 'row', gap: spacing.stackSm, marginTop: spacing.stackSm },
  confirmationActionsCompact: { flexDirection: 'column' },
  cancelAction: {
    flex: 1,
    minHeight: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: borders.hairline,
    borderColor: colors.borderMuted,
  },
  logoutAction: {
    flex: 1,
    minHeight: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.critical,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.stackSm,
    paddingTop: spacing.stackSm,
    borderTopWidth: borders.hairline,
    borderTopColor: colors.borderMuted,
  },
  securityText: { flex: 1 },
  pressed: { opacity: 0.78 },
});
