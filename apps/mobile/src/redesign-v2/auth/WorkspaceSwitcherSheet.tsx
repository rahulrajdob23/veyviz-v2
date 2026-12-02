import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx
import React from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { Avatar, Icon, PrimaryButton, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useScreenInsets } from '../design-system/safeArea';
import { useModalAnimationType } from '../state/ReduceMotionContext';
import { useOptionalServices } from '../state/ServicesContext';
import { signOutConsequence } from './signOutCopy';

export type WorkspaceSwitcherWorkspace = {
  tenantId: string;
  displayLabel: string;
};

// The design draws the drag handle 40 wide and 4 tall (prototype line 498) and
// the pick/unpicked marker on a 24 circle (prototype 1303). These are shapes,
// not spacing or type, so they are plain geometry the way Avatar's own SIZE is.
const HANDLE_WIDTH = 40;
const HANDLE_HEIGHT = 4;
const MARK_SIZE = 24;
const MARK_TICK_SIZE = 16;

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
  isFingerprintEnrolled,
}: {
  visible: boolean;
  onClose: () => void;
  workspaces: readonly WorkspaceSwitcherWorkspace[];
  activeTenantId: string | null;
  /** Adding another account and switching to a different known business both
   * fund through the same re-authentication path - each business has its own
   * login, so there is no silent, tokenless hop between them. */
  onSwitchAccount: () => void;
  /** Optional: re-authenticate and land on the business that was tapped. Without
   * it a tap only reopens account selection, which makes the list decorative -
   * the owner picked a business and did not arrive at it. */
  onSelectWorkspace?: (workspace: WorkspaceSwitcherWorkspace) => void;
  onSignOut: () => void;
  /** Asked at the moment Sign out is tapped, never once when the sheet opened:
   * fingerprint unlock is turned on and off in Settings, and an answer read on
   * mount would leave this question owing the owner a sentence it never says.
   * Without it the question is still asked, it just cannot name the fingerprint. */
  isFingerprintEnrolled?: () => Promise<boolean>;
}) {
  const { t } = useTranslation('auth');
  const theme = useTheme();
  const checkingAccess = useOptionalServices()?.checkingForegroundAccess === true;
  // Signing out ends the session and drops the fingerprint enrolment with it, so
  // it asks first - the same two-step the account sheet in RedesignV2App uses.
  // One stray thumb on a bottom sheet must not log the owner out of a security app.
  const [confirmingSignOut, setConfirmingSignOut] = React.useState(false);
  const [fingerprintEnrolled, setFingerprintEnrolled] = React.useState(false);
  // Counts the visits, so an answer arriving after the sheet was shut is dropped rather than
  // leaving the question armed for the next time it is opened.
  const visit = React.useRef(0);
  React.useEffect(() => {
    if (!visible || !checkingAccess) return;
    visit.current += 1;
    setConfirmingSignOut(false);
    setFingerprintEnrolled(false);
    onClose();
  }, [visible, checkingAccess, onClose]);

  // The sheet is a Modal, so it draws in its own window outside the app's
  // SafeAreaView and gets none of its padding; useScreenInsets explains the rest.
  const insetBottom = useScreenInsets().bottom;

  // An owner who turned on "remove animations" in Android accessibility settings
  // gets the sheet without the slide.
  const animationType = useModalAnimationType();

  function close() {
    visit.current += 1;
    setConfirmingSignOut(false);
    onClose();
  }

  function askAboutSigningOut() {
    if (!isFingerprintEnrolled) {
      setConfirmingSignOut(true);
      return;
    }
    const asked = visit.current;
    void isFingerprintEnrolled().then((enrolled) => {
      if (visit.current !== asked) return;
      setFingerprintEnrolled(enrolled);
      setConfirmingSignOut(true);
    });
  }

  function chooseWorkspace(workspace: WorkspaceSwitcherWorkspace) {
    close();
    if (workspace.tenantId === activeTenantId) return;
    if (onSelectWorkspace) onSelectWorkspace(workspace);
    else onSwitchAccount();
  }

  function addAnotherAccount() {
    close();
    onSwitchAccount();
  }

  if (checkingAccess) return null;
  return (
    <Modal animationType={animationType} transparent visible={visible} onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        {/* The dimmed area is a sibling of the sheet, not its parent. As a parent it was a
            Pressable carrying an accessibility label, and a labelled Pressable groups
            everything inside it into one element - so a screen-reader owner heard the whole
            sheet announced as a single button called "Close account switcher" and could not
            reach one business, let alone choose it. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closeSwitcher')}
          onPress={close}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: theme.color.scrim,
          }}
        />
        {/* maxHeight caps the sheet against the full screen height - its parent is the
            flex:1 container, so the percentage has something definite to resolve against.
            Without it the sheet grows off the top of the phone once a few businesses
            are listed, and nothing inside it can be reached.

            Drawn over the scrim, so a tap anywhere on it stops here rather than closing the
            sheet; that is what the tap-swallowing Pressable used to be for, and a plain View
            does it without grouping its children away from a screen reader. */}
        {/* Deliberately NOT marked as an accessibility-modal view. Doing that walls off
            everything outside this panel from a screen reader - and the one labelled way out
            of the sheet, "Close account switcher", is outside it on purpose, because as a
            parent it grouped the whole sheet into a single button. Marking this modal made
            that button unreachable, so a screen-reader owner who opened the sheet had no
            announced way to shut it again. The Modal above already owns its own window and
            the scrim already covers the app behind it, so there is nothing left to wall off. */}
        <View
          testID="workspace-switcher-sheet"
          style={{
            maxHeight: '70%',
            backgroundColor: theme.color.surface,
            borderTopLeftRadius: theme.radius.xl,
            borderTopRightRadius: theme.radius.xl,
            paddingTop: theme.spacing.sm,
            paddingHorizontal: theme.spacing.md,
            paddingBottom: theme.spacing.md + insetBottom,
            gap: theme.spacing.sm,
          }}
        >
          {/* The design's drag handle - the only visible sign that this panel can be
              dismissed, since the way out is a tap on the dimmed area behind it. */}
          <View
            accessible={false}
            style={{
              width: HANDLE_WIDTH,
              height: HANDLE_HEIGHT,
              borderRadius: theme.radius.pill,
              backgroundColor: theme.color.border,
              alignSelf: 'center',
            }}
          />

          {/* flexShrink lets this give up height to the capped sheet, which is what turns it
              into a scrolling viewport instead of an overflowing column.

              It used to wrap the list of businesses alone, so everything under it - "Add
              another account", "Sign out", and the two buttons the sign-out question puts in
              their place - sat outside any scroll at all. On a small phone, or at a large
              system font, that fixed block is taller than the 70% the sheet is capped to, and
              "Yes, sign out" goes off the bottom edge with no way to reach it: the owner is
              asked a question they cannot answer and cannot dismiss except by tapping away.
              Everything below the drag handle scrolls now. */}
          <ScrollView
            testID="workspace-switcher-list"
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: theme.spacing.sm }}
          >
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.section,
                lineHeight: theme.lineHeight.section,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              {t('switchBusiness')}
            </Text>
            {/* Supporting line, so it is set below the list it explains rather than
                competing with it (design: 500 13px against the heading's 700 18px). */}
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                lineHeight: theme.lineHeight.label,
                fontFamily: theme.fontFamily.medium,
              }}
            >
              {t('businessLogin')}
            </Text>

            {/* The businesses sit closer to one another than to anything else in the
                sheet, so they read as one set of choices rather than as loose rows. */}
            <View style={{ gap: theme.spacing.xs }}>
              {workspaces.map((workspace) => {
                const current = workspace.tenantId === activeTenantId;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={workspace.displayLabel}
                    accessibilityState={{ selected: current }}
                    key={workspace.tenantId}
                    onPress={() => chooseWorkspace(workspace)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: theme.spacing.sm,
                      minHeight: theme.touch.minimum,
                      padding: theme.spacing.sm,
                      borderRadius: theme.radius.lg,
                      borderWidth: 1.5,
                      // Each business is its own outlined card, and the one you are
                      // in is filled and outlined in the brand colour. Before this,
                      // three names stacked into one grey wall and the only answer to
                      // "which am I in?" was a small tick at the far right edge.
                      borderColor: current ? theme.color.primary : theme.color.border,
                      backgroundColor: current ? theme.color.primarySoft : theme.color.surface,
                    }}
                  >
                    <Avatar name={workspace.displayLabel} />
                    <Text
                      style={{
                        flex: 1,
                        color: theme.color.text,
                        fontSize: theme.fontSize.body,
                        lineHeight: theme.lineHeight.body,
                        fontWeight: current ? theme.fontWeight.bold : theme.fontWeight.regular,
                        fontFamily: current ? theme.fontFamily.bold : theme.fontFamily.regular,
                      }}
                    >
                      {workspace.displayLabel}
                    </Text>
                    {/* Every row carries a marker, filled on the current business and
                      empty on the others, so the choice reads like a set of options
                      rather than one row that happens to have an extra icon. */}
                    <View
                      accessible={current}
                      accessibilityLabel={current ? t('currentWorkspace') : undefined}
                      style={{
                        width: MARK_SIZE,
                        height: MARK_SIZE,
                        borderRadius: theme.radius.pill,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: current ? 0 : 1.5,
                        borderColor: theme.color.border,
                        backgroundColor: current ? theme.color.primary : 'transparent',
                      }}
                    >
                      {current ? (
                        <Icon color={theme.color.surface} name="check" size={MARK_TICK_SIZE} />
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {/* Outside the group above on purpose. Sitting among the businesses, this
                action looked like a fourth business under the three real ones. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('addAccount')}
              onPress={addAnotherAccount}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: theme.spacing.xs,
                minHeight: theme.touch.minimum + 4,
                borderRadius: theme.radius.lg,
                backgroundColor: theme.color.surface2,
                opacity: pressed ? 0.9 : 1,
              })}
            >
              <Icon color={theme.color.text} name="add-circle-outline" size={20} />
              <Text
                style={{
                  color: theme.color.text,
                  fontSize: theme.fontSize.body,
                  lineHeight: theme.lineHeight.body,
                  fontWeight: theme.fontWeight.semibold,
                  fontFamily: theme.fontFamily.semibold,
                }}
              >
                {t('addAccount')}
              </Text>
            </Pressable>

            {/* A whole spacing step away from the neutral action above it, because the
                next control ends the session and the two used to sit 12px apart. */}
            <View style={{ marginTop: theme.spacing.xs, gap: theme.spacing.xs }}>
              {confirmingSignOut ? (
                <>
                  {/* The question appears in place of the button that was just pressed, with no
                      navigation and no new screen, so a screen reader said nothing at all - the
                      owner was left holding a Sign out button that had silently become two
                      different buttons. Announced the moment it appears, the same way a rejected
                      sign-in is announced under the password field. */}
                  <Text
                    accessibilityLiveRegion="assertive"
                    accessibilityRole="alert"
                    style={{
                      color: theme.color.text2,
                      fontSize: theme.fontSize.body,
                      lineHeight: theme.lineHeight.body,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {signOutConsequence(fingerprintEnrolled, t)}
                  </Text>
                  <PrimaryButton
                    label={t('yesSignOut')}
                    onPress={() => {
                      close();
                      onSignOut();
                    }}
                  />
                  <SecondaryButton
                    label={t('staySignedIn')}
                    onPress={() => setConfirmingSignOut(false)}
                  />
                </>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('signOut')}
                  onPress={askAboutSigningOut}
                  style={({ pressed }) => ({
                    minHeight: theme.touch.minimum + 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: theme.radius.lg,
                    backgroundColor: theme.color.dangerSoft,
                    opacity: pressed ? 0.9 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: theme.color.danger,
                      fontSize: theme.fontSize.body,
                      lineHeight: theme.lineHeight.body,
                      fontWeight: theme.fontWeight.semibold,
                      fontFamily: theme.fontFamily.semibold,
                    }}
                  >
                    {t('signOut')}
                  </Text>
                </Pressable>
              )}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
