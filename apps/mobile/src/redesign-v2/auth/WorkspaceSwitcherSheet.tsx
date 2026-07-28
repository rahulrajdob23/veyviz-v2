// apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx
import React from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { Avatar } from '../design-system/components';
import { useTheme } from '../design-system/theme';

export type WorkspaceSwitcherWorkspace = {
  tenantId: string;
  displayLabel: string;
};

/**
 * A6 Account / workspace switcher - a thumb-zone bottom sheet listing the
 * signed-in workspace(s) by name, with a way to add another account and to
 * sign out. Copy: docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md
 * "## A6 Account / workspace switcher".
 *
 * Driven entirely by props bound to useAuthController(), the same way
 * AuthNavigator wires its screens - no own auth logic, no new session state.
 *
 * The design shows a role line per workspace ("Owner - 5 businesses"). The
 * discovery API returns only { tenantId, displayLabel } - no role, no business
 * count - so that line is omitted rather than invented. Reported as a missing
 * contract; see the task return value.
 *
 * A tenant id is never rendered - only the human displayLabel.
 */
export function WorkspaceSwitcherSheet({
  visible,
  onClose,
  workspaces,
  activeTenantId,
  onSwitchAccount,
  onSelectWorkspace,
  onSignOut,
}: {
  visible: boolean;
  onClose: () => void;
  workspaces: readonly WorkspaceSwitcherWorkspace[];
  activeTenantId: string | null;
  /** Adding another account and switching to a different known tenant both
   * fund through the same re-authentication path - each business is a
   * separate tenant with its own login, so there is no silent, tokenless
   * hop between them. */
  onSwitchAccount: () => void;
  /** Optional: re-authenticate and land on the business that was tapped. Without
   * it a tap only reopens account selection, which makes the list decorative -
   * the owner picked a business and did not arrive at it. */
  onSelectWorkspace?: (workspace: WorkspaceSwitcherWorkspace) => void;
  onSignOut: () => void;
}) {
  const theme = useTheme();

  function chooseWorkspace(workspace: WorkspaceSwitcherWorkspace) {
    onClose();
    if (workspace.tenantId === activeTenantId) return;
    if (onSelectWorkspace) onSelectWorkspace(workspace);
    else onSwitchAccount();
  }

  function addAnotherAccount() {
    onClose();
    onSwitchAccount();
  }

  function signOut() {
    onClose();
    onSignOut();
  }

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <Pressable
        accessibilityLabel="Close account switcher"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: theme.color.scrim, justifyContent: 'flex-end' }}
      >
        {/* Swallow taps inside the sheet so they don't fall through to the scrim's close. */}
        <Pressable onPress={() => undefined}>
          <View
            style={{
              backgroundColor: theme.color.surface,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
              padding: theme.spacing.md,
              gap: theme.spacing.sm,
            }}
          >
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.section,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              Switch tenant
            </Text>
            <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
              Each business is a separate tenant with its own login.
            </Text>

            <ScrollView>
              {workspaces.map((workspace) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={workspace.displayLabel}
                  key={workspace.tenantId}
                  onPress={() => chooseWorkspace(workspace)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: theme.spacing.sm,
                    minHeight: theme.touch.minimum,
                    paddingVertical: theme.spacing.xs,
                  }}
                >
                  <Avatar name={workspace.displayLabel} />
                  <Text
                    style={{
                      flex: 1,
                      color: theme.color.text,
                      fontSize: theme.fontSize.body,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {workspace.displayLabel}
                  </Text>
                  {workspace.tenantId === activeTenantId ? (
                    <MaterialIcons
                      accessibilityLabel="Current workspace"
                      name={'check-circle' as never}
                      size={20}
                      color={theme.color.primary}
                    />
                  ) : null}
                </Pressable>
              ))}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add another account"
                onPress={addAnotherAccount}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: theme.spacing.sm,
                  minHeight: theme.touch.minimum,
                  paddingVertical: theme.spacing.xs,
                }}
              >
                <MaterialIcons
                  name={'add-circle-outline' as never}
                  size={22}
                  color={theme.color.primary}
                />
                <Text
                  style={{
                    color: theme.color.primary,
                    fontSize: theme.fontSize.body,
                    fontWeight: theme.fontWeight.semibold,
                    fontFamily: theme.fontFamily.semibold,
                  }}
                >
                  Add another account
                </Text>
              </Pressable>
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              onPress={signOut}
              style={{
                minHeight: theme.touch.minimum,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                style={{
                  color: theme.color.danger,
                  fontSize: theme.fontSize.body,
                  fontWeight: theme.fontWeight.semibold,
                  fontFamily: theme.fontFamily.semibold,
                }}
              >
                Sign out
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
